// SPDX-License-Identifier: (GPL-2.0 OR MIT)
/*
 * Raw-NAND behavioural simulator. What it models:
 *   - erase before program, pages programmed in ascending order within a block;
 *   - power loss during a program (page left torn, or written without the status
 *     arriving) and during an erase (every page independently keeps its content, reads
 *     erased, or is torn; the block is undefined until it is erased again);
 *   - wear-out: erases fail once a block passes its endurance;
 *   - random program failures;
 *   - read disturb: reads of a block accumulate until it is erased; near the limit reads
 *     report "marginal", past it they are uncorrectable;
 *   - factory and grown bad-block marks.
 * What it does not model: individual bit errors and the ECC that corrects them,
 * retention loss over time, and timing.
 */
#include "nand_sim.h"
#include <stdlib.h>
#include <string.h>

enum { P_ERASED = 0, P_PROG = 1, P_TORN = 2 };

struct nand_sim {
    nand_sim_cfg cfg;
    uint8_t  *data, *pstate, *bad, *undefined;
    sf_oob_t *oob;
    uint32_t *ec, *reads, *next_pg, *end_limit, *rd_limit;
    bool      powered;
    uint64_t  cut_after, ops, violations, rng;
};

static uint64_t rnd(nand_sim_t *n)
{
    uint64_t x = n->rng;
    x ^= x >> 12; x ^= x << 25; x ^= x >> 27;
    n->rng = x;
    return x * 0x2545F4914F6CDD1Dull;
}

static uint32_t spread(nand_sim_t *n, uint32_t mean, uint32_t pct)
{
    if (!mean || !pct) return mean;
    uint32_t span = (uint32_t)((uint64_t)mean * pct / 100);
    return mean - span + (uint32_t)(rnd(n) % (2 * (uint64_t)span + 1));
}

nand_sim_t *nand_sim_new(const nand_sim_cfg *cfg)
{
    nand_sim_t *n = calloc(1, sizeof *n);
    size_t pages = (size_t)cfg->blocks * cfg->pages_per_block;
    n->cfg = *cfg;
    n->rng = cfg->seed * 0x9E3779B97F4A7C15ull + 0x1234567ull;
    n->data = malloc(pages * cfg->page_size);
    memset(n->data, 0xFF, pages * cfg->page_size);
    n->pstate = calloc(pages, 1);
    n->oob = calloc(pages, sizeof *n->oob);
    n->bad = calloc(cfg->blocks, 1);
    n->undefined = calloc(cfg->blocks, 1);
    n->ec = calloc(cfg->blocks, sizeof(uint32_t));
    n->reads = calloc(cfg->blocks, sizeof(uint32_t));
    n->next_pg = calloc(cfg->blocks, sizeof(uint32_t));
    n->end_limit = calloc(cfg->blocks, sizeof(uint32_t));
    n->rd_limit = calloc(cfg->blocks, sizeof(uint32_t));
    for (uint32_t b = 0; b < cfg->blocks; b++) {
        n->end_limit[b] = spread(n, cfg->endurance, cfg->endurance_spread_pct);
        n->rd_limit[b] = spread(n, cfg->read_disturb_limit, 10);
        if (cfg->factory_bad_permille && rnd(n) % 1000 < cfg->factory_bad_permille) n->bad[b] = 1;
    }
    n->powered = true;
    return n;
}

void nand_sim_free(nand_sim_t *n)
{
    if (!n) return;
    free(n->data); free(n->pstate); free(n->oob); free(n->bad); free(n->undefined);
    free(n->ec); free(n->reads); free(n->next_pg); free(n->end_limit); free(n->rd_limit);
    free(n);
}

/* True if this operation is the one during which power fails. */
static bool power_fails_now(nand_sim_t *n)
{
    n->ops++;
    if (n->cut_after && --n->cut_after == 0) { n->powered = false; return true; }
    return false;
}

static int sim_read(void *ctx, uint32_t blk, uint32_t pg, uint8_t *data, sf_oob_t *oob)
{
    nand_sim_t *n = ctx;
    size_t p = (size_t)blk * n->cfg.pages_per_block + pg;
    if (!n->powered) return SF_NAND_POWER_LOST;
    n->reads[blk]++;
    if (n->pstate[p] == P_ERASED) {
        memset(data, 0xFF, n->cfg.page_size);
        memset(oob, 0xFF, sizeof *oob);
        return SF_NAND_ERASED;
    }
    if (n->pstate[p] == P_TORN) return SF_NAND_ECC_FAIL;
    if (n->rd_limit[blk] && n->reads[blk] > n->rd_limit[blk]) return SF_NAND_ECC_FAIL;
    memcpy(data, n->data + p * n->cfg.page_size, n->cfg.page_size);
    *oob = n->oob[p];
    if (n->rd_limit[blk] && n->reads[blk] > n->rd_limit[blk] / 5 * 4) return SF_NAND_MARGINAL;
    return SF_NAND_OK;
}

static int sim_program(void *ctx, uint32_t blk, uint32_t pg, const uint8_t *data, const sf_oob_t *oob)
{
    nand_sim_t *n = ctx;
    size_t p = (size_t)blk * n->cfg.pages_per_block + pg;
    if (!n->powered) return SF_NAND_POWER_LOST;
    bool cut = power_fails_now(n);
    if (n->bad[blk] || n->undefined[blk] || n->pstate[p] != P_ERASED || pg < n->next_pg[blk]) {
        n->violations++;
        n->pstate[p] = P_TORN;
        return cut ? SF_NAND_POWER_LOST : SF_NAND_PROG_FAIL;
    }
    n->next_pg[blk] = pg + 1;
    if (cut && (rnd(n) & 1)) { n->pstate[p] = P_TORN; return SF_NAND_POWER_LOST; }
    if (!cut && n->cfg.prog_fail_ppm && rnd(n) % 1000000 < n->cfg.prog_fail_ppm) {
        n->pstate[p] = P_TORN;
        return SF_NAND_PROG_FAIL;
    }
    memcpy(n->data + p * n->cfg.page_size, data, n->cfg.page_size);
    n->oob[p] = *oob;
    n->pstate[p] = P_PROG;
    return cut ? SF_NAND_POWER_LOST : SF_NAND_OK;   /* written, but the status never arrived */
}

static int sim_erase(void *ctx, uint32_t blk)
{
    nand_sim_t *n = ctx;
    size_t p0 = (size_t)blk * n->cfg.pages_per_block;
    if (!n->powered) return SF_NAND_POWER_LOST;
    bool cut = power_fails_now(n);
    if (n->bad[blk]) n->violations++;
    if (cut) {
        for (uint32_t pg = 0; pg < n->cfg.pages_per_block; pg++) {
            uint64_t r = rnd(n) % 3;
            if (r == 0) n->pstate[p0 + pg] = P_ERASED;
            else if (r == 1 && n->pstate[p0 + pg] != P_ERASED) n->pstate[p0 + pg] = P_TORN;
        }
        n->undefined[blk] = 1;
        return SF_NAND_POWER_LOST;
    }
    n->ec[blk]++;
    if (n->end_limit[blk] && n->ec[blk] > n->end_limit[blk]) {
        for (uint32_t pg = 0; pg < n->cfg.pages_per_block; pg++) n->pstate[p0 + pg] = P_TORN;
        n->undefined[blk] = 1;
        return SF_NAND_ERASE_FAIL;
    }
    memset(n->pstate + p0, P_ERASED, n->cfg.pages_per_block);
    n->reads[blk] = 0;
    n->next_pg[blk] = 0;
    n->undefined[blk] = 0;
    return SF_NAND_OK;
}

static bool sim_is_bad(void *ctx, uint32_t blk) { return ((nand_sim_t *)ctx)->bad[blk]; }
static void sim_mark_bad(void *ctx, uint32_t blk) { ((nand_sim_t *)ctx)->bad[blk] = 1; }

void nand_sim_ops(nand_sim_t *n, sf_nand_ops *ops)
{
    ops->ctx = n;
    ops->blocks = n->cfg.blocks;
    ops->pages_per_block = n->cfg.pages_per_block;
    ops->page_size = n->cfg.page_size;
    ops->read = sim_read;
    ops->program = sim_program;
    ops->erase = sim_erase;
    ops->is_bad = sim_is_bad;
    ops->mark_bad = sim_mark_bad;
}

void nand_sim_power_cut_after(nand_sim_t *n, uint64_t k) { n->cut_after = k; }
void nand_sim_power_on(nand_sim_t *n) { n->powered = true; n->cut_after = 0; }
bool nand_sim_powered(const nand_sim_t *n) { return n->powered; }
uint64_t nand_sim_ops_done(const nand_sim_t *n) { return n->ops; }
uint64_t nand_sim_violations(const nand_sim_t *n) { return n->violations; }
uint32_t nand_sim_erase_count(const nand_sim_t *n, uint32_t blk) { return n->ec[blk]; }
bool nand_sim_is_bad(const nand_sim_t *n, uint32_t blk) { return n->bad[blk]; }

void nand_sim_corrupt(nand_sim_t *n, uint32_t blk, uint32_t pg)
{
    size_t p = (size_t)blk * n->cfg.pages_per_block + pg;
    n->data[p * n->cfg.page_size + 7] ^= 0x10;
}
