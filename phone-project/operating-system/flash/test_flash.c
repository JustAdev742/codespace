// SPDX-License-Identifier: (GPL-2.0 OR MIT)
/*
 * Tests for strata_flash against the NAND simulator. Every test keeps a shadow copy of
 * what the layer has acknowledged and checks the flash against it. One JSON object per
 * test goes to stdout; the exit status is the number of failed tests.
 */
#include "nand_sim.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PSZ 512
#define PPB 32
#define UPB (PPB - 2)
#define EPB (PPB - 1)
#define MAX_X 4

typedef struct {
    nand_sim_t *sim;
    sf_nand_ops ops;
    sf_config   cfg;
    sf_t       *s;
    uint32_t   *ver, next_ver;                 /* shadow of Tier U: version per page, 0 = never written */
    struct { bool exists; uint32_t n, ver; } x[MAX_X];   /* shadow of the extents, id = index + 1 */
    uint64_t    fails, mount_power_cuts, rng;
    char        why[240];
} env_t;

static uint64_t rnd(env_t *e)
{
    uint64_t x = e->rng;
    x ^= x >> 12; x ^= x << 25; x ^= x >> 27;
    e->rng = x;
    return x * 0x2545F4914F6CDD1Dull;
}

#define FAIL(e, ...) do { if (!(e)->fails++) snprintf((e)->why, sizeof (e)->why, __VA_ARGS__); } while (0)
#define CHECK(e, cond, ...) do { if (!(cond)) FAIL(e, __VA_ARGS__); } while (0)

static void fill(uint8_t *p, uint32_t a, uint32_t b)
{
    uint64_t x = (((uint64_t)a << 32) | b) * 0x9E3779B97F4A7C15ull + 1;
    if (!b) { memset(p, 0, PSZ); return; }
    for (uint32_t i = 0; i < PSZ; i++) { x ^= x << 13; x ^= x >> 7; x ^= x << 17; p[i] = (uint8_t)(x >> 24); }
}

static bool same(const uint8_t *p, uint32_t a, uint32_t b)
{
    uint8_t q[PSZ];
    fill(q, a, b);
    return !memcmp(p, q, PSZ);
}

static void env_init(env_t *e, const nand_sim_cfg *nc, const sf_config *fc, uint64_t seed)
{
    memset(e, 0, sizeof *e);
    nand_sim_cfg c = *nc;
    c.pages_per_block = PPB; c.page_size = PSZ; c.seed = seed;
    e->sim = nand_sim_new(&c);
    nand_sim_ops(e->sim, &e->ops);
    e->cfg = *fc;
    e->ver = calloc(fc->user_capacity_pages, sizeof(uint32_t));
    e->next_ver = 1;
    e->rng = seed * 0xD1342543DE82EF95ull + 99;
}

static void env_free(env_t *e)
{
    sf_unmount(e->s);
    nand_sim_free(e->sim);
    free(e->ver);
}

/* Mount, restoring power and trying again if it fails during the mount itself. */
static bool env_mount(env_t *e)
{
    for (int tries = 0; tries < 50; tries++) {
        int err;
        e->s = sf_mount(&e->ops, &e->cfg, &err);
        if (e->s) {
            int sc = sf_selfcheck(e->s);
            CHECK(e, !sc, "selfcheck after mount = %d", sc);
            return true;
        }
        if (err != SF_ERR_POWER) { FAIL(e, "mount failed with %d", err); return false; }
        e->mount_power_cuts++;
        nand_sim_power_on(e->sim);
    }
    FAIL(e, "mount never completed");
    return false;
}

static void env_remount(env_t *e)
{
    sf_unmount(e->s);
    e->s = NULL;
    nand_sim_power_on(e->sim);
    env_mount(e);
}

static int w(env_t *e, uint32_t lpn)
{
    uint8_t buf[PSZ];
    uint32_t v = e->next_ver++;
    fill(buf, lpn, v);
    int r = sf_write(e->s, lpn, buf);
    if (r == SF_OK) e->ver[lpn] = v;
    return r;
}

static void verify_user(env_t *e)
{
    uint8_t buf[PSZ];
    for (uint32_t l = 0; l < e->cfg.user_capacity_pages; l++) {
        int r = sf_read(e->s, l, buf);
        if (r != SF_OK) { FAIL(e, "read of page %u returned %d", l, r); return; }
        if (!same(buf, l, e->ver[l])) { FAIL(e, "page %u does not hold version %u", l, e->ver[l]); return; }
    }
}

static void verify_extents(env_t *e)
{
    uint8_t buf[PSZ];
    for (uint32_t i = 0; i < MAX_X && i < e->cfg.max_extents; i++) {
        uint32_t n = sf_extent_pages(e->s, i + 1);
        if (n != (e->x[i].exists ? e->x[i].n : 0)) { FAIL(e, "extent %u has %u pages, expected %u", i + 1, n, e->x[i].exists ? e->x[i].n : 0); return; }
        for (uint32_t k = 0; k < n; k++) {
            int r = sf_extent_read(e->s, i + 1, k, buf);
            if (r != SF_OK) { FAIL(e, "extent %u page %u read returned %d", i + 1, k, r); return; }
            if (!same(buf, 0x80000000u + i * 0x10000u + k, e->x[i].ver)) { FAIL(e, "extent %u page %u has wrong data", i + 1, k); return; }
        }
    }
}

static void verify_all(env_t *e) { verify_user(e); verify_extents(e); }

/* Create, write and commit extent `i`. *stage: 0 = not committed when the call returned. */
static int x_make(env_t *e, uint32_t i, uint32_t n, int *stage)
{
    uint8_t buf[PSZ];
    uint32_t v = e->next_ver++;
    *stage = 0;
    int r = sf_extent_create(e->s, i + 1, n);
    for (uint32_t k = 0; k < n && !r; k++) {
        fill(buf, 0x80000000u + i * 0x10000u + k, v);
        r = sf_extent_write(e->s, i + 1, k, buf);
    }
    if (!r) { *stage = 1; r = sf_extent_commit(e->s, i + 1); }
    if (!r) { e->x[i].exists = true; e->x[i].n = n; e->x[i].ver = v; }
    else { e->x[i].n = n; e->x[i].ver = v; }           /* kept for the after-power-loss check */
    return r;
}

static void erase_spread(env_t *e, uint32_t *min, uint32_t *max)
{
    *min = 0xFFFFFFFFu; *max = 0;
    for (uint32_t b = 0; b < e->ops.blocks; b++) {
        if (nand_sim_is_bad(e->sim, b)) continue;
        uint32_t c = nand_sim_erase_count(e->sim, b);
        if (c < *min) *min = c;
        if (c > *max) *max = c;
    }
}

static int report(env_t *e, const char *name, const char *metrics)
{
    uint64_t v = nand_sim_violations(e->sim);
    CHECK(e, v == 0, "%llu NAND rule violations", (unsigned long long)v);
    printf("{\"test\": \"%s\", \"pass\": %s%s%s%s%s%s}\n", name, e->fails ? "false" : "true",
           metrics[0] ? ", " : "", metrics, e->fails ? ", \"why\": \"" : "", e->fails ? e->why : "", e->fails ? "\"" : "");
    fflush(stdout);
    return e->fails != 0;
}

static const sf_config CFG = { .user_capacity_pages = 900, .op_percent = 10, .gc_low_water = 4,
                               .rd_threshold = 1000000, .wl_delta = 0, .max_extents = MAX_X };

/* ------------------------------------------------------------------------------------ */

static int t_basic(uint64_t seed)
{
    env_t e; char m[300];
    nand_sim_cfg nc = { .blocks = 64 };
    env_init(&e, &nc, &CFG, seed);
    env_mount(&e);
    for (uint32_t l = 0; l < 900; l += 2) CHECK(&e, w(&e, l) == SF_OK, "write failed");
    for (uint32_t i = 0; i < 2000; i++) CHECK(&e, w(&e, (uint32_t)(rnd(&e) % 900)) == SF_OK, "overwrite failed");
    verify_all(&e);
    env_remount(&e);
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    /* The summaries must make mounting cheaper than reading every page. */
    CHECK(&e, st.mount_page_reads < (uint64_t)64 * PPB / 2, "mount read %llu pages", (unsigned long long)st.mount_page_reads);
    snprintf(m, sizeof m, "\"mount_page_reads\": %llu, \"pages_on_device\": %u", (unsigned long long)st.mount_page_reads, 64 * PPB);
    int r = report(&e, "basic_write_read_remount", m);
    env_free(&e);
    return r;
}

/* Fill Tier U, then overwrite `mult` times its size; hot_pct = 0 for uniform, else the
 * share of pages that take 80 % of the writes. */
static double churn(env_t *e, uint32_t mult, uint32_t hot_pct)
{
    uint32_t cap = e->cfg.user_capacity_pages, hot = cap * hot_pct / 100;
    for (uint32_t l = 0; l < cap; l++) CHECK(e, w(e, l) == SF_OK, "fill failed at %u", l);
    sf_stats a, b; sf_get_stats(e->s, &a);
    for (uint64_t i = 0; i < (uint64_t)cap * mult; i++) {
        uint32_t l = hot && rnd(e) % 100 < 80 ? (uint32_t)(rnd(e) % hot) : (uint32_t)(rnd(e) % cap);
        int r = w(e, l);
        if (r != SF_OK) { FAIL(e, "write %llu returned %d", (unsigned long long)i, r); break; }
    }
    sf_get_stats(e->s, &b);
    return (double)(b.nand_programs - a.nand_programs) / (double)(b.host_writes - a.host_writes);
}

static int t_gc(uint64_t seed)
{
    env_t e; char m[300];
    nand_sim_cfg nc = { .blocks = 96 };
    sf_config fc = CFG; fc.user_capacity_pages = 1800;
    env_init(&e, &nc, &fc, seed);
    env_mount(&e);
    double wa = churn(&e, 20, 0);
    verify_all(&e);
    env_remount(&e);
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    snprintf(m, sizeof m, "\"host_writes\": %llu, \"write_amplification\": %.3f", (unsigned long long)e.next_ver - 1, wa);
    int r = report(&e, "garbage_collection", m);
    env_free(&e);
    return r;
}

/* Write amplification of this layer at two spare-space settings and two workloads. */
static int t_write_amp(uint64_t seed)
{
    char m[400] = ""; int bad = 0; env_t last; bool have = false;
    static const struct { uint32_t cap, op, hot; const char *name; } C[] = {
        { 5400, 7, 0, "spare7pct_uniform" }, { 5400, 7, 20, "spare7pct_hot20" },
        { 4800, 20, 0, "spare20pct_uniform" }, { 4800, 20, 20, "spare20pct_hot20" } };
    for (int i = 0; i < 4; i++) {
        env_t e;
        nand_sim_cfg nc = { .blocks = 200 };
        sf_config fc = CFG; fc.user_capacity_pages = C[i].cap; fc.op_percent = C[i].op;
        env_init(&e, &nc, &fc, seed + i);
        env_mount(&e);
        double wa = churn(&e, 8, C[i].hot);
        verify_all(&e);
        snprintf(m + strlen(m), sizeof m - strlen(m), "%s\"%s\": %.2f", i ? ", " : "", C[i].name, wa);
        CHECK(&e, wa >= 1.0 && wa < 40.0, "write amplification %.2f out of range", wa);
        if (have) { bad += last.fails != 0; env_free(&last); }
        last = e; have = true;
    }
    int r = report(&last, "write_amplification", m);
    env_free(&last);
    return r + bad;
}

/* Cold user data and a cold extent that never change, hot pages that never stop. */
static void wear_run(uint64_t seed, uint32_t wl_delta, uint32_t *spread, sf_stats *st, env_t *e)
{
    nand_sim_cfg nc = { .blocks = 96 };
    sf_config fc = CFG; fc.user_capacity_pages = 1200; fc.wl_delta = wl_delta;
    int stage;
    env_init(e, &nc, &fc, seed);
    env_mount(e);
    CHECK(e, x_make(e, 0, 20 * EPB, &stage) == SF_OK, "extent create failed");
    for (uint32_t l = 0; l < 1200; l++) CHECK(e, w(e, l) == SF_OK, "fill failed");
    for (uint32_t i = 0; i < 150000; i++) {
        int r = w(e, (uint32_t)(rnd(e) % 120));
        if (r != SF_OK) { FAIL(e, "hot write returned %d", r); break; }
    }
    verify_all(e);
    sf_get_stats(e->s, st);                 /* counters are per mount: read them before remounting */
    env_remount(e);
    verify_all(e);
    uint32_t lo, hi;
    erase_spread(e, &lo, &hi);
    *spread = hi - lo;
}

static int t_wear(uint64_t seed)
{
    env_t on, off; char m[400]; uint32_t s_on, s_off; sf_stats a, b;
    wear_run(seed, 8, &s_on, &a, &on);
    wear_run(seed, 0, &s_off, &b, &off);
    CHECK(&on, s_on <= 16, "erase-count spread %u with wear levelling on", s_on);
    CHECK(&on, s_off > 32, "erase-count spread only %u with wear levelling off: the workload does not stress it", s_off);
    CHECK(&on, a.wl_extent_moves > 0, "no extent block was ever moved for wear");
    CHECK(&on, off.fails == 0, "run without wear levelling failed: %.150s", off.why);
    snprintf(m, sizeof m, "\"spread_with_levelling\": %u, \"spread_without\": %u, \"levelling_moves\": %llu, \"of_which_extent_blocks\": %llu, "
             "\"mean_erase_count\": %.1f", s_on, s_off, (unsigned long long)a.wl_moves, (unsigned long long)a.wl_extent_moves, a.mean_erase);
    int r = report(&on, "wear_levelling_across_tiers", m);
    env_free(&on); env_free(&off);
    return r;
}

/* Random work with the power cut at a random program or erase, hundreds of times. */
static int t_power(uint64_t seed, uint32_t iters)
{
    env_t e; char m[400]; uint8_t buf[PSZ];
    nand_sim_cfg nc = { .blocks = 96, .read_disturb_limit = 6000 };
    sf_config fc = CFG; fc.user_capacity_pages = 1500; fc.max_extents = 3; fc.rd_threshold = 3000; fc.wl_delta = 8;
    uint64_t cuts_in = 0, x_made = 0, x_del = 0, x_ref = 0;
    env_init(&e, &nc, &fc, seed);
    env_mount(&e);
    for (uint32_t it = 0; it < iters && !e.fails; it++) {
        int pend = 0, stage = 0; uint32_t p_lpn = 0, p_ver = 0, p_x = 0;     /* pend: 1 write, 2 make, 3 delete */
        nand_sim_power_cut_after(e.sim, 1 + rnd(&e) % 300);
        for (;;) {
            uint32_t op = (uint32_t)(rnd(&e) % 100), xi = (uint32_t)(rnd(&e) % 3);
            int r = SF_OK;
            if (op < 70) {
                p_lpn = rnd(&e) % 100 < 80 ? (uint32_t)(rnd(&e) % 300) : (uint32_t)(rnd(&e) % 1500);
                p_ver = e.next_ver;
                r = w(&e, p_lpn);
                if (r == SF_ERR_POWER) pend = 1;
            } else if (op < 80) {
                uint32_t l = (uint32_t)(rnd(&e) % 1500);
                r = sf_read(e.s, l, buf);
                if (r == SF_OK) CHECK(&e, same(buf, l, e.ver[l]), "page %u wrong before the cut", l);
            } else if (op < 85) {
                if (e.x[xi].exists) continue;
                r = x_make(&e, xi, 20 + (uint32_t)(rnd(&e) % 100), &stage);
                if (r == SF_ERR_POWER) { pend = 2; p_x = xi; }
                else if (r == SF_OK) x_made++;
            } else if (op < 88) {
                if (!e.x[xi].exists) continue;
                r = sf_extent_delete(e.s, xi + 1);
                if (r == SF_ERR_POWER) { pend = 3; p_x = xi; }
                else if (r == SF_OK) { e.x[xi].exists = false; x_del++; }
            } else if (op < 94) {
                if (!e.x[xi].exists) continue;
                r = sf_extent_note_sweeps(e.s, xi + 1, 20 + (uint32_t)(rnd(&e) % 60));
                if (!r && sf_extent_needs_refresh(e.s, xi + 1)) { r = sf_extent_refresh(e.s, xi + 1); x_ref += r == SF_OK; }
            } else if (op < 97) {
                r = sf_extent_checkpoint(e.s);
            } else {
                if (!e.x[xi].exists) continue;
                uint32_t k = (uint32_t)(rnd(&e) % e.x[xi].n);
                r = sf_extent_read(e.s, xi + 1, k, buf);
                if (r == SF_OK) CHECK(&e, same(buf, 0x80000000u + xi * 0x10000u + k, e.x[xi].ver), "extent page wrong before the cut");
            }
            if (r == SF_ERR_POWER) break;
            if (r != SF_OK) { FAIL(&e, "operation %u returned %d in iteration %u", op, r, it); break; }
        }
        if (e.fails) break;
        cuts_in++;
        sf_unmount(e.s); e.s = NULL;
        nand_sim_power_on(e.sim);
        if (rnd(&e) % 100 < 30) nand_sim_power_cut_after(e.sim, 1 + rnd(&e) % 3);   /* and again while mounting */
        if (!env_mount(&e)) break;
        nand_sim_power_on(e.sim);
        if (pend == 1) {                       /* the unacknowledged write: old or new, nothing else */
            int r = sf_read(e.s, p_lpn, buf);
            CHECK(&e, r == SF_OK, "read of the in-flight page returned %d", r);
            if (same(buf, p_lpn, p_ver)) e.ver[p_lpn] = p_ver;
        } else if (pend == 2) {                /* the extent exists whole, or not at all */
            uint32_t n = sf_extent_pages(e.s, p_x + 1);
            CHECK(&e, n == 0 || (n == e.x[p_x].n && stage == 1), "extent %u has %u pages after a cut in stage %d", p_x + 1, n, stage);
            e.x[p_x].exists = n != 0;
        } else if (pend == 3) {
            e.x[p_x].exists = sf_extent_pages(e.s, p_x + 1) != 0;
        }
        verify_all(&e);
    }
    /* Nothing may be left behind: delete every extent, remount, count extent blocks. */
    for (uint32_t i = 0; i < 3 && !e.fails; i++)
        if (e.x[i].exists) { CHECK(&e, sf_extent_delete(e.s, i + 1) == SF_OK, "final delete failed"); e.x[i].exists = false; }
    if (!e.fails) {
        env_remount(&e);
        verify_all(&e);
        sf_stats st; sf_get_stats(e.s, &st);
        CHECK(&e, st.extent_blocks == 0, "%u extent blocks left with no extent", st.extent_blocks);
    }
    snprintf(m, sizeof m, "\"power_cuts\": %llu, \"of_which_during_mount\": %llu, \"extents_made\": %llu, \"deleted\": %llu, \"refreshed\": %llu, "
             "\"nand_operations\": %llu", (unsigned long long)(cuts_in + e.mount_power_cuts), (unsigned long long)e.mount_power_cuts,
             (unsigned long long)x_made, (unsigned long long)x_del, (unsigned long long)x_ref, (unsigned long long)nand_sim_ops_done(e.sim));
    int r = report(&e, "power_loss_torture", m);
    env_free(&e);
    return r;
}

/* Factory bad blocks and random program failures, with an extent written through them. */
static int t_bad_blocks(uint64_t seed)
{
    env_t e; char m[300]; int stage;
    nand_sim_cfg nc = { .blocks = 96, .prog_fail_ppm = 150, .factory_bad_permille = 30 };
    sf_config fc = CFG; fc.user_capacity_pages = 1200;
    env_init(&e, &nc, &fc, seed);
    env_mount(&e);
    CHECK(&e, x_make(&e, 0, 100, &stage) == SF_OK, "extent create failed");
    for (uint32_t l = 0; l < 1200; l++) CHECK(&e, w(&e, l) == SF_OK, "fill failed");
    for (uint32_t i = 0; i < 40000; i++) {
        int r = w(&e, (uint32_t)(rnd(&e) % 1200));
        if (r != SF_OK) { FAIL(&e, "write returned %d", r); break; }
    }
    CHECK(&e, sf_extent_delete(e.s, 1) == SF_OK, "delete failed");
    e.x[0].exists = false;
    CHECK(&e, x_make(&e, 1, 150, &stage) == SF_OK, "second extent failed");
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    uint64_t grown = st.bad_blocks_grown;
    env_remount(&e);
    verify_all(&e);
    uint32_t factory = 0;
    for (uint32_t b = 0; b < 96; b++) factory += nand_sim_is_bad(e.sim, b);
    factory -= (uint32_t)grown;
    CHECK(&e, grown >= 3, "only %llu blocks failed in use: the failure path was not exercised", (unsigned long long)grown);
    snprintf(m, sizeof m, "\"blocks\": 96, \"bad_from_factory\": %u, \"failed_in_use_and_retired\": %llu", factory, (unsigned long long)grown);
    int r = report(&e, "bad_blocks_and_program_failures", m);
    env_free(&e);
    return r;
}

/* Blocks wear out: writing must stop with an error, and what was acknowledged must stay. */
static int t_wear_out(uint64_t seed)
{
    env_t e; char m[300]; int r = SF_OK; uint64_t writes = 0;
    nand_sim_cfg nc = { .blocks = 64, .endurance = 60, .endurance_spread_pct = 20 };
    sf_config fc = CFG; fc.wl_delta = 6;
    env_init(&e, &nc, &fc, seed);
    env_mount(&e);
    for (uint32_t l = 0; l < 900 && !r; l++) r = w(&e, l);
    while (!r && writes < 2000000) { r = w(&e, (uint32_t)(rnd(&e) % 900)); writes++; }
    CHECK(&e, r == SF_ERR_FULL, "writing ended with %d, expected the full error", r);
    verify_all(&e);
    env_remount(&e);
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    uint64_t erases = 0;
    for (uint32_t b = 0; b < 64; b++) erases += nand_sim_erase_count(e.sim, b);
    /* How much of the cycles the blocks were good for had been used when writing stopped. */
    double used = (double)erases / (64.0 * 60);
    snprintf(m, sizeof m, "\"host_writes_before_full\": %llu, \"bad_blocks_at_end\": %u, \"of_blocks\": 64, "
             "\"share_of_mean_rated_cycles_used\": %.2f", (unsigned long long)writes, st.bad_blocks, used);
    int rc = report(&e, "wear_out_to_end_of_life", m);
    env_free(&e);
    return rc;
}

/* A few pages read over and over. threshold: the layer's own count; 0 = rely on the
 * NAND's marginal-read status alone. */
static int t_read_disturb(uint64_t seed, uint32_t threshold, const char *name)
{
    env_t e; char m[300]; uint8_t buf[PSZ];
    nand_sim_cfg nc = { .blocks = 64, .read_disturb_limit = 2000 };
    sf_config fc = CFG; fc.rd_threshold = threshold ? threshold : 1000000000u;
    env_init(&e, &nc, &fc, seed);
    env_mount(&e);
    for (uint32_t l = 0; l < 300; l++) CHECK(&e, w(&e, l) == SF_OK, "fill failed");
    for (uint32_t i = 0; i < 400000 && !e.fails; i++) {
        uint32_t l = (i % 8) * 37;
        int r = sf_read(e.s, l, buf);
        if (r != SF_OK) FAIL(&e, "read %u of page %u returned %d", i, l, r);
        else CHECK(&e, same(buf, l, e.ver[l]), "page %u wrong at read %u", l, i);
    }
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    CHECK(&e, st.refreshes > 0, "no block was refreshed");
    CHECK(&e, st.uncorrectable_reads == 0, "%llu uncorrectable reads", (unsigned long long)st.uncorrectable_reads);
    snprintf(m, sizeof m, "\"reads\": 400000, \"simulated_limit_per_block\": 2000, \"blocks_refreshed\": %llu, \"uncorrectable\": %llu",
             (unsigned long long)st.refreshes, (unsigned long long)st.uncorrectable_reads);
    int r = report(&e, name, m);
    env_free(&e);
    return r;
}

/* Build one environment with a 100-page extent and some user data. */
static void x_env(env_t *e, uint64_t seed, bool with_extent)
{
    nand_sim_cfg nc = { .blocks = 64, .read_disturb_limit = 6000 };
    sf_config fc = CFG; fc.rd_threshold = 3000;
    int stage;
    env_init(e, &nc, &fc, seed);
    env_mount(e);
    for (uint32_t l = 0; l < 200; l++) CHECK(e, w(e, l) == SF_OK, "fill failed");
    if (with_extent) CHECK(e, x_make(e, 0, 100, &stage) == SF_OK, "extent create failed");
}

/* Cut the power at every single program and erase of an extent operation, one run each. */
static int t_extent_exhaustive(uint64_t seed)
{
    char m[400]; env_t last; bool have = false; int bad = 0;
    uint32_t trials[3] = { 0, 0, 0 }, kept_new = 0, absent = 0;
    for (int what = 0; what < 3; what++) {          /* 0 refresh, 1 create+write+commit, 2 delete */
        for (uint64_t k = 1, sd = 0; ; sd = (sd + 1) % 4, k += sd == 0) {
            env_t e; int r = SF_OK, stage = 1;
            x_env(&e, seed + sd, what != 1);
            sf_stats before; sf_get_stats(e.s, &before);
            if (what == 0) CHECK(&e, sf_extent_note_sweeps(e.s, 1, 120) == SF_OK && sf_extent_needs_refresh(e.s, 1), "extent not due");
            nand_sim_power_cut_after(e.sim, k);
            if (what == 0) r = sf_extent_refresh(e.s, 1);
            if (what == 1) r = x_make(&e, 0, 100, &stage);
            if (what == 2) { r = sf_extent_delete(e.s, 1); if (!r) e.x[0].exists = false; }
            bool done = r == SF_OK;                 /* k is past the end of the operation */
            CHECK(&e, r == SF_OK || r == SF_ERR_POWER, "operation returned %d at cut %llu", r, (unsigned long long)k);
            env_remount(&e);
            if (e.s && !done) {
                uint32_t n = sf_extent_pages(e.s, 1);
                if (what == 0) CHECK(&e, n == 100, "extent gone after a cut during refresh");
                if (what == 1) { CHECK(&e, n == 0 || (n == 100 && stage == 1), "extent half-made: %u pages, stage %d", n, stage); e.x[0].exists = n != 0; kept_new += n != 0; absent += n == 0; }
                if (what == 2) e.x[0].exists = n != 0;
            }
            if (e.s) {
                verify_all(&e);
                sf_stats st; sf_get_stats(e.s, &st);
                uint32_t want = e.x[0].exists ? 4 : 0;        /* 100 pages = 4 blocks; anything else is a leak */
                CHECK(&e, st.extent_blocks == want, "%u extent blocks after cut %llu, expected %u", st.extent_blocks, (unsigned long long)k, want);
                if (what == 0 && done) CHECK(&e, !sf_extent_needs_refresh(e.s, 1), "still due after a completed refresh");
            }
            trials[what] += !done;
            if (have) { bad += last.fails != 0; if (last.fails) fprintf(stderr, "extent_exhaustive: %s\n", last.why); env_free(&last); }
            last = e; have = true;
            if ((done && sd == 3) || e.fails) break;
        }
    }
    snprintf(m, sizeof m, "\"cuts_during_refresh\": %u, \"cuts_during_create\": %u, \"cuts_during_delete\": %u, \"seeds_per_cut_point\": 4, "
             "\"create_cuts_leaving_extent\": %u, \"create_cuts_leaving_nothing\": %u", trials[0], trials[1], trials[2], kept_new, absent);
    CHECK(&last, trials[0] >= 400 && trials[1] >= 400 && trials[2] >= 36 && kept_new && absent, "too few cut points or outcomes exercised");
    int r = report(&last, "extent_power_cut_at_every_step", m);
    env_free(&last);
    return r + bad;
}

/* Sweeps counted by hardware push an extent over its limit; refresh must keep it readable. */
static int t_extent_disturb(uint64_t seed)
{
    env_t e; char m[300]; uint8_t buf[PSZ]; uint32_t refreshes = 0;
    x_env(&e, seed, true);
    for (uint32_t sweep = 0; sweep < 1500 && !e.fails; sweep++) {
        for (uint32_t k = 0; k < 100; k++) {
            int r = sf_extent_read(e.s, 1, k, buf);
            if (r != SF_OK) { FAIL(&e, "sweep %u page %u returned %d", sweep, k, r); break; }
        }
        if (sf_extent_needs_refresh(e.s, 1)) { CHECK(&e, sf_extent_refresh(e.s, 1) == SF_OK, "refresh failed"); refreshes++; }
        if (sweep % 100 == 99) { CHECK(&e, sf_extent_checkpoint(e.s) == SF_OK, "checkpoint failed"); env_remount(&e); }
    }
    verify_all(&e);
    sf_stats st; sf_get_stats(e.s, &st);
    CHECK(&e, refreshes > 0 && st.uncorrectable_reads == 0, "refreshes %u, uncorrectable %llu", refreshes, (unsigned long long)st.uncorrectable_reads);
    snprintf(m, sizeof m, "\"sweeps\": 1500, \"reads_per_block\": %u, \"simulated_limit_per_block\": 6000, \"refreshes\": %u", 1500 * EPB, refreshes);
    int r = report(&e, "extent_read_disturb_refresh", m);
    env_free(&e);
    return r;
}

/* Flip one bit in every page on the device: no read may return wrong data as good. */
static int t_corruption(uint64_t seed)
{
    env_t e; char m[200]; uint8_t buf[PSZ]; uint32_t caught = 0, wrong = 0;
    x_env(&e, seed, true);
    for (uint32_t b = 0; b < 64; b++) for (uint32_t p = 1; p < PPB; p++) nand_sim_corrupt(e.sim, b, p);
    for (uint32_t l = 0; l < 200; l++) {
        int r = sf_read(e.s, l, buf);
        caught += r == SF_ERR_DATA_LOST;
        wrong += r == SF_OK;
    }
    for (uint32_t k = 0; k < 100; k++) {
        int r = sf_extent_read(e.s, 1, k, buf);
        caught += r == SF_ERR_DATA_LOST;
        wrong += r == SF_OK;
    }
    CHECK(&e, wrong == 0 && caught == 300, "%u corrupted pages returned as good, %u caught", wrong, caught);
    snprintf(m, sizeof m, "\"corrupted_pages_read\": 300, \"reported_as_lost\": %u, \"returned_as_good\": %u", caught, wrong);
    int r = report(&e, "silent_corruption_is_caught", m);
    env_free(&e);
    return r;
}

int main(int argc, char **argv)
{
    uint64_t seed = argc > 1 ? strtoull(argv[1], NULL, 0) : 1;
    uint32_t iters = argc > 2 ? (uint32_t)strtoul(argv[2], NULL, 0) : 400;
    int bad = 0;
    bad += t_basic(seed);
    bad += t_gc(seed);
    bad += t_write_amp(seed);
    bad += t_wear(seed);
    bad += t_power(seed, iters);
    bad += t_bad_blocks(seed);
    bad += t_wear_out(seed);
    bad += t_read_disturb(seed, 1000, "read_disturb_by_count");
    bad += t_read_disturb(seed, 0, "read_disturb_by_marginal_status");
    bad += t_extent_exhaustive(seed);
    bad += t_extent_disturb(seed);
    bad += t_corruption(seed);
    return bad;
}
