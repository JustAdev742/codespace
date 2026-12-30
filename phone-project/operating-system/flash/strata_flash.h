/* SPDX-License-Identifier: (GPL-2.0 OR MIT) */
/*
 * strata_flash — reference flash management for the Strata storage tiers on raw NAND.
 *
 *   Tier U (user storage): a log-structured, page-mapped translation layer with garbage
 *     collection, wear levelling, bad-block retirement, read-disturb refresh and
 *     power-loss recovery.
 *   Tier W (weight extents): runs of whole blocks written once and read by a fixed
 *     schedule, refreshed one block at a time when their read count says so.
 *
 * Both tiers draw blocks from one pool, so wear is levelled across them.
 *
 * This is a reference implementation exercised against a NAND simulator
 * (nand_sim.c, test_flash.c). It is not product firmware: the maps live in RAM, there is
 * one thread, there is no TRIM, and error correction is assumed to sit below the
 * sf_nand_ops interface. README.md lists what a product would add.
 */
#ifndef STRATA_FLASH_H
#define STRATA_FLASH_H

#include <stdbool.h>
#include <stdint.h>

/* Results of the NAND operations below this layer. */
enum {
    SF_NAND_OK = 0,
    SF_NAND_ERASED = 1,        /* read of a never-programmed page */
    SF_NAND_MARGINAL = 2,      /* read corrected, but close to the correction limit (MTD's -EUCLEAN) */
    SF_NAND_ECC_FAIL = -1,     /* uncorrectable read */
    SF_NAND_PROG_FAIL = -2,
    SF_NAND_ERASE_FAIL = -3,
    SF_NAND_POWER_LOST = -4,
};

enum {
    SF_OK = 0,
    SF_ERR_POWER = -10,        /* power was lost; unmount and mount again */
    SF_ERR_FULL = -11,         /* no space: capacity budget, or too many blocks worn out */
    SF_ERR_RANGE = -12,
    SF_ERR_DATA_LOST = -13,    /* the page cannot be read back */
    SF_ERR_STATE = -14,
    SF_ERR_CONFIG = -15,
};

/* Spare-area record written with every page. */
typedef struct {
    uint32_t tag;              /* logical page number, or a block-header / summary / extent tag */
    uint32_t aux;              /* user page: flags; extent page: page index within the extent */
    uint64_t seq;              /* global write sequence number */
    uint32_t erase_count;      /* of this block when the page was written */
    uint32_t crc;              /* over the fields above and the page data */
} sf_oob_t;

/* What the layer needs from the NAND below it (a controller driver, or the simulator). */
typedef struct {
    void    *ctx;
    uint32_t blocks, pages_per_block, page_size;
    int  (*read)(void *ctx, uint32_t blk, uint32_t pg, uint8_t *data, sf_oob_t *oob);
    int  (*program)(void *ctx, uint32_t blk, uint32_t pg, const uint8_t *data, const sf_oob_t *oob);
    int  (*erase)(void *ctx, uint32_t blk);
    bool (*is_bad)(void *ctx, uint32_t blk);
    void (*mark_bad)(void *ctx, uint32_t blk);
} sf_nand_ops;

/* The same values must be passed at every mount; a product would keep them in a superblock. */
typedef struct {
    uint32_t user_capacity_pages;  /* logical size of Tier U */
    uint32_t op_percent;           /* spare blocks kept for Tier U, as a share of its size */
    uint32_t gc_low_water;         /* collect when fewer blocks than this are free (>= 4) */
    uint32_t rd_threshold;         /* reads of one block before it is refreshed */
    uint32_t wl_delta;             /* erase-count spread that triggers static wear levelling (0 = off) */
    uint32_t max_extents;
} sf_config;

typedef struct {
    uint64_t host_writes, host_reads, nand_programs, nand_reads, erases;
    uint64_t gc_runs, gc_copies, wl_moves, wl_extent_moves, refreshes, extent_block_moves;
    uint64_t bad_blocks_grown, mount_page_reads, uncorrectable_reads, mount_erases;
    uint32_t free_blocks, bad_blocks, extent_blocks, min_erase, max_erase;
    double   mean_erase;
} sf_stats;

typedef struct sf sf_t;

/* Mount; blank flash is formatted. Returns NULL and sets *err on failure. */
sf_t    *sf_mount(const sf_nand_ops *ops, const sf_config *cfg, int *err);
void     sf_unmount(sf_t *s);                       /* frees RAM only; nothing needs flushing */
uint32_t sf_capacity_pages(const sf_t *s);
void     sf_get_stats(const sf_t *s, sf_stats *out);
int      sf_selfcheck(const sf_t *s);               /* 0 if the in-RAM state is consistent */

/* Tier U. A write is durable when the call returns SF_OK. */
int sf_write(sf_t *s, uint32_t lpn, const uint8_t *data);
int sf_read(sf_t *s, uint32_t lpn, uint8_t *data);          /* never-written pages read as zeros */

/* Tier W. Create, write pages 0..n-1 in order, commit; the extent exists only once committed. */
int sf_extent_create(sf_t *s, uint32_t id, uint32_t n_pages);
int sf_extent_write(sf_t *s, uint32_t id, uint32_t idx, const uint8_t *data);
int sf_extent_commit(sf_t *s, uint32_t id);
int sf_extent_read(sf_t *s, uint32_t id, uint32_t idx, uint8_t *data);
int sf_extent_delete(sf_t *s, uint32_t id);
uint32_t sf_extent_pages(const sf_t *s, uint32_t id);       /* 0 if the extent does not exist */
/* Physical location of an extent page, for programming the carousel's track bases. */
int sf_extent_locate(const sf_t *s, uint32_t id, uint32_t idx, uint32_t *blk, uint32_t *pg);
/* Reads done by hardware (the carousel): whole sweeps of the extent, and marginal-read reports. */
int sf_extent_note_sweeps(sf_t *s, uint32_t id, uint32_t sweeps);
int sf_extent_note_marginal(sf_t *s, uint32_t id, uint32_t idx);
bool sf_extent_needs_refresh(const sf_t *s, uint32_t id);
int sf_extent_refresh(sf_t *s, uint32_t id);                /* move the blocks that are due; locations change */
int sf_extent_checkpoint(sf_t *s);                          /* persist the read counters */

uint32_t sf_crc32(uint32_t crc, const void *p, uint32_t n);

#endif
