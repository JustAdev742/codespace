/* SPDX-License-Identifier: (GPL-2.0 OR MIT) */
/* A raw-NAND behavioural simulator with fault injection, for testing strata_flash. */
#ifndef NAND_SIM_H
#define NAND_SIM_H
#include "strata_flash.h"

typedef struct {
    uint32_t blocks, pages_per_block, page_size;
    uint32_t endurance;            /* mean erase cycles a block survives (0 = unlimited) */
    uint32_t endurance_spread_pct; /* +/- per-block variation */
    uint32_t read_disturb_limit;   /* reads of a block since its erase before pages fail (0 = off) */
    uint32_t prog_fail_ppm;        /* random program failures, per million programs */
    uint32_t factory_bad_permille;
    uint64_t seed;
} nand_sim_cfg;

typedef struct nand_sim nand_sim_t;

nand_sim_t *nand_sim_new(const nand_sim_cfg *cfg);
void     nand_sim_free(nand_sim_t *n);
void     nand_sim_ops(nand_sim_t *n, sf_nand_ops *ops);
/* Cut power during the k-th program or erase from now (1 = the next one); 0 = never. */
void     nand_sim_power_cut_after(nand_sim_t *n, uint64_t k);
void     nand_sim_power_on(nand_sim_t *n);
bool     nand_sim_powered(const nand_sim_t *n);
uint64_t nand_sim_ops_done(const nand_sim_t *n);     /* programs + erases */
/* Programs on non-erased or out-of-order pages, on blocks left undefined by a failed or
 * interrupted erase, or on blocks marked bad. Must stay zero. */
uint64_t nand_sim_violations(const nand_sim_t *n);
void     nand_sim_corrupt(nand_sim_t *n, uint32_t blk, uint32_t pg);  /* silent bit flip */
uint32_t nand_sim_erase_count(const nand_sim_t *n, uint32_t blk);
bool     nand_sim_is_bad(const nand_sim_t *n, uint32_t blk);
#endif
