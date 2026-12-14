// SPDX-License-Identifier: (GPL-2.0 OR MIT)
/*
 * strata_flash — reference flash management for raw NAND. See strata_flash.h for the
 * interface and README.md for the design, the tests and the limits.
 *
 * On-flash layout of a block:
 *   page 0            header: the block's erase count, written right after each erase
 *   user block        pages 1..P-2 data (logical page number and sequence in the spare
 *                     area), page P-1 a summary of the block so that mounting reads one
 *                     page instead of P
 *   extent block      pages 1..P-1 data (extent id and page index in the spare area)
 * Extent records (size, state, read count) are ordinary logical pages just above the
 * user range, so they get the same garbage collection and power-loss handling.
 *
 * The newest copy of a logical page is the one with the highest sequence number. Nothing
 * else needs to be written atomically: every state change is one page program.
 */
#include "strata_flash.h"
#include <stdlib.h>
#include <string.h>

#ifndef SF_MUTATE
#define SF_MUTATE 0        /* 1..8 plant one fault each, to check that the tests notice (run_tests.py) */
#endif

#define TAG_HDR      0xFFFFFFF0u
#define TAG_SUMMARY  0xFFFFFFF1u
#define TAG_EXT_BASE 0xE0000000u          /* extent page: TAG_EXT_BASE + id */
#define EXT_ID_MAX   0x00FFFFFFu
#define NONE         0xFFFFFFFFu
#define FLAG_LOST    1u                   /* tombstone: the page's data could not be recovered */
#define META_MAGIC   0x58544D53u
#define META_COMMITTED 1u
#define META_DELETED   2u

enum { B_FREE, B_OPEN, B_CLOSED, B_EXTENT, B_BAD };

typedef struct { uint32_t lpn, flags; uint64_t seq; } sum_entry;          /* 16 bytes on flash */
typedef struct { uint32_t magic, id, n_pages, state; uint64_t born_seq, reads; } meta_rec;
typedef struct { uint32_t blk, pg; } front_t;

typedef struct {
    bool      in_use, committed, damaged;
    uint32_t  id, n_pages, n_blocks, written;
    uint32_t *blocks;
    uint64_t  born_seq, reads_ckpt;
} extent_t;

struct sf {
    sf_nand_ops ops;
    sf_config   cfg;
    uint32_t    nblk, ppb, psz, upb, epb;      /* upb/epb: data pages per user/extent block */
    uint32_t    cap, nlpn;                     /* user pages; user + extent-record pages */
    uint32_t   *l2p, *p2l;
    uint8_t    *lost, *state;
    uint32_t   *ec, *valid, *reads, *ext_of, *ext_idx;
    uint32_t    free_count;
    uint64_t    seq;
    front_t     front[2];                      /* 0: host writes, 1: garbage collection */
    sum_entry  *sum[2];
    extent_t   *ext;
    uint8_t    *xbuf, *sumbuf, *zero, *metabuf;
    bool        dead, in_wl;
    sf_stats    st;
};

/* ---------------------------------------------------------------- low level ---------- */

uint32_t sf_crc32(uint32_t crc, const void *p, uint32_t n)
{
    const uint8_t *b = p;
    crc = ~crc;
    while (n--) {
        crc ^= *b++;
        for (int k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1)));
    }
    return ~crc;
}

static uint32_t oob_crc(const sf_oob_t *o, const uint8_t *data, uint32_t n)
{
    uint32_t c = sf_crc32(0, o, 20);           /* tag, aux, seq, erase_count */
    return sf_crc32(c, data, n);
}

/* Read a page. Returns SF_NAND_OK, _ERASED, _ECC_FAIL (also on a CRC mismatch) or _POWER_LOST. */
static int n_read(sf_t *s, uint32_t blk, uint32_t pg, uint8_t *data, sf_oob_t *oob)
{
    int r = s->ops.read(s->ops.ctx, blk, pg, data, oob);
    s->st.nand_reads++;
    if (r == SF_NAND_POWER_LOST) { s->dead = true; return r; }
    s->reads[blk]++;
    if (r == SF_NAND_MARGINAL) {               /* good data, but the block is due for a refresh */
#if SF_MUTATE != 4
        if (s->reads[blk] < s->cfg.rd_threshold) s->reads[blk] = s->cfg.rd_threshold;
#endif
        r = SF_NAND_OK;
    }
#if SF_MUTATE != 6
    if (r == SF_NAND_OK && oob->crc != oob_crc(oob, data, s->psz)) r = SF_NAND_ECC_FAIL;
#endif
    return r;
}

static int n_prog(sf_t *s, uint32_t blk, uint32_t pg, const uint8_t *data, sf_oob_t *oob)
{
    oob->erase_count = s->ec[blk];
    oob->crc = oob_crc(oob, data, s->psz);
    int r = s->ops.program(s->ops.ctx, blk, pg, data, oob);
    s->st.nand_programs++;
    if (r == SF_NAND_POWER_LOST) s->dead = true;
    return r;
}

static void set_state(sf_t *s, uint32_t blk, uint8_t st)
{
    if (s->state[blk] == B_FREE) s->free_count--;
    if (st == B_FREE) s->free_count++;
    s->state[blk] = st;
}

static void mark_bad(sf_t *s, uint32_t blk)
{
    s->ops.mark_bad(s->ops.ctx, blk);
    set_state(s, blk, B_BAD);
    s->ext_of[blk] = NONE;
    s->st.bad_blocks_grown++;
}

static void forget_block(sf_t *s, uint32_t blk)
{
    for (uint32_t pg = 0; pg < s->ppb; pg++) s->p2l[blk * s->ppb + pg] = NONE;
    s->valid[blk] = 0;
    s->reads[blk] = 0;
    s->ext_of[blk] = NONE;
}

/* Erase a block, write its header and put it in the free pool. A block that fails either
 * step is retired; that is not an error for the caller. The caller has already moved or
 * given up everything the block held. */
static int erase_to_free(sf_t *s, uint32_t blk)
{
    int r = s->ops.erase(s->ops.ctx, blk);
    if (r == SF_NAND_POWER_LOST) { s->dead = true; return SF_ERR_POWER; }
    forget_block(s, blk);
    if (r != SF_NAND_OK) { mark_bad(s, blk); return SF_OK; }
    s->st.erases++;
    s->ec[blk]++;
    sf_oob_t o = { .tag = TAG_HDR };
    r = n_prog(s, blk, 0, s->zero, &o);
    if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
    if (r != SF_NAND_OK) { mark_bad(s, blk); return SF_OK; }
    set_state(s, blk, B_FREE);
    return SF_OK;
}

/* Take a block out of the free pool: the least worn for hot data, the most worn for cold. */
static int alloc_block(sf_t *s, bool most_worn, uint8_t new_state, uint32_t *out)
{
    uint32_t best = NONE;
    for (uint32_t b = 0; b < s->nblk; b++) {
        if (s->state[b] != B_FREE) continue;
        if (best == NONE || (most_worn ? s->ec[b] > s->ec[best] : s->ec[b] < s->ec[best])) best = b;
    }
    if (best == NONE) return SF_ERR_FULL;
    set_state(s, best, new_state);
    *out = best;
    return SF_OK;
}

static void map_set(sf_t *s, uint32_t lpn, uint32_t ppn, uint32_t flags)
{
    uint32_t old = s->l2p[lpn];
    if (old != NONE) { s->valid[old / s->ppb]--; s->p2l[old] = NONE; }
    s->l2p[lpn] = ppn;
    s->p2l[ppn] = lpn;
    s->valid[ppn / s->ppb]++;
    s->lost[lpn] = (flags & FLAG_LOST) != 0;
}

/* ---------------------------------------------------------------- the user log ------- */

static int gc_copy_out(sf_t *s, uint32_t blk);

/* A block that failed a program: move what it holds elsewhere and stop using it. */
static int retire_block(sf_t *s, uint32_t blk)
{
#if SF_MUTATE != 7
    int r = gc_copy_out(s, blk);
    if (r) return r;
#endif
    mark_bad(s, blk);
    return SF_OK;
}

/* Append one logical page to a frontier and point the map at it. */
static int log_append(sf_t *s, int fi, uint32_t lpn, uint32_t flags, const uint8_t *data)
{
    for (;;) {
        front_t *f = &s->front[fi];
        if (f->blk == NONE) {
            uint32_t b;
            int r = alloc_block(s, fi == 1, B_OPEN, &b);
            if (r) return r;
            f->blk = b;
            f->pg = 1;
            for (uint32_t i = 0; i < s->ppb; i++) s->sum[fi][i] = (sum_entry){ NONE, 0, 0 };
        }
        uint32_t blk = f->blk, pg = f->pg;
        sf_oob_t o = { .tag = lpn, .aux = flags, .seq = ++s->seq };
        int r = n_prog(s, blk, pg, data, &o);
        if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
        if (r != SF_NAND_OK) {
            f->blk = NONE;
            set_state(s, blk, B_CLOSED);
            r = retire_block(s, blk);
            if (r) return r;
            continue;
        }
        s->sum[fi][pg] = (sum_entry){ lpn, flags, o.seq };
        map_set(s, lpn, blk * s->ppb + pg, flags);
        if (++f->pg == s->ppb - 1) {                 /* data pages full: summarise and close */
            f->blk = NONE;
            set_state(s, blk, B_CLOSED);
#if SF_MUTATE == 8
            memcpy(s->sumbuf, &s->sum[fi][0], (size_t)s->upb * sizeof(sum_entry));
#else
            memcpy(s->sumbuf, &s->sum[fi][1], (size_t)s->upb * sizeof(sum_entry));
#endif
            sf_oob_t so = { .tag = TAG_SUMMARY, .seq = ++s->seq };
            r = n_prog(s, blk, s->ppb - 1, s->sumbuf, &so);
            if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
            if (r != SF_NAND_OK) {
                /* The data is written and mapped, so the caller's write has succeeded.
                 * If there is no room to move the block now, it stays readable and the
                 * next mount scans it page by page. */
                r = retire_block(s, blk);
                if (r == SF_ERR_POWER) return r;
            }
        }
        return SF_OK;
    }
}

/* Copy every live page of a block to the collection frontier. */
static int gc_copy_out(sf_t *s, uint32_t blk)
{
    uint8_t *buf = malloc(s->psz);      /* own buffer: a failed program below can nest another copy */
    int rc = SF_OK;
    for (uint32_t pg = 1; pg < s->ppb - 1 && !rc; pg++) {
        uint32_t lpn = s->p2l[blk * s->ppb + pg];
        sf_oob_t o;
        if (lpn == NONE) continue;
#if SF_MUTATE == 2
        if (pg & 1) { s->valid[blk]--; s->p2l[blk * s->ppb + pg] = NONE; s->l2p[lpn] = NONE; continue; }
#endif
        int r = n_read(s, blk, pg, buf, &o);
        if (r == SF_NAND_POWER_LOST) { rc = SF_ERR_POWER; break; }
        if (r != SF_NAND_OK || o.tag != lpn) {       /* unreadable: record that, do not invent data */
            s->st.uncorrectable_reads++;
            memset(buf, 0, s->psz);
            rc = log_append(s, 1, lpn, FLAG_LOST, buf);
        } else {
            rc = log_append(s, 1, lpn, o.aux, buf);
            if (!rc) s->st.gc_copies++;
        }
    }
    free(buf);
    return rc;
}

static int gc_block(sf_t *s, uint32_t blk)
{
    int r = gc_copy_out(s, blk);
    return r ? r : erase_to_free(s, blk);
}

static int extent_move_block(sf_t *s, uint32_t blk);

/* Static wear levelling: when the least-worn block that holds data lags the most-worn
 * block by more than wl_delta, move its data out so that the block rejoins the pool. */
static int wear_level(sf_t *s)
{
#if SF_MUTATE == 5
    return SF_OK;
#endif
    if (!s->cfg.wl_delta || s->in_wl || s->free_count < 2) return SF_OK;
    uint32_t max_ec = 0, cand = NONE;
    for (uint32_t b = 0; b < s->nblk; b++) {
        if (s->state[b] == B_BAD) continue;
        if (s->ec[b] > max_ec) max_ec = s->ec[b];
        bool holds_cold = s->state[b] == B_CLOSED || (s->state[b] == B_EXTENT && s->ext_of[b] != NONE);
        if (holds_cold && (cand == NONE || s->ec[b] < s->ec[cand])) cand = b;
    }
    if (cand == NONE || max_ec - s->ec[cand] <= s->cfg.wl_delta) return SF_OK;
    bool is_ext = s->state[cand] == B_EXTENT;
    s->in_wl = true;
    int r = is_ext ? extent_move_block(s, cand) : gc_block(s, cand);
    s->in_wl = false;
    if (!r) { s->st.wl_moves++; s->st.wl_extent_moves += is_ext; }
    return r;
}

/* Collect garbage until at least `want` blocks are free. */
static int reclaim(sf_t *s, uint32_t want)
{
    while (s->free_count < want) {
        uint32_t v = NONE;
        for (uint32_t b = 0; b < s->nblk; b++) {
            if (s->state[b] != B_CLOSED) continue;
            if (v == NONE || s->valid[b] < s->valid[v] || (s->valid[b] == s->valid[v] && s->ec[b] < s->ec[v])) v = b;
        }
        if (v == NONE || s->valid[v] >= s->upb) return SF_ERR_FULL;   /* nothing to gain anywhere */
        int r = gc_block(s, v);
        if (r) return r;
        s->st.gc_runs++;
        r = wear_level(s);
        if (r) return r;
    }
    return SF_OK;
}

/* A user block has been read often enough to be at risk: rewrite what it holds. */
static int refresh_user_block(sf_t *s, uint32_t blk)
{
    for (int i = 0; i < 2; i++)
        if (s->front[i].blk == blk) { s->front[i].blk = NONE; set_state(s, blk, B_CLOSED); }
    int r = reclaim(s, 2);
    if (r) return r == SF_ERR_FULL ? SF_OK : r;      /* no room to move it now; try again later */
    if (s->state[blk] != B_CLOSED) return SF_OK;     /* the collection above may already have taken it */
    r = gc_block(s, blk);
    if (!r) s->st.refreshes++;
    return r;
}

int sf_write(sf_t *s, uint32_t lpn, const uint8_t *data)
{
    if (s->dead) return SF_ERR_POWER;
    if (lpn >= s->cap) return SF_ERR_RANGE;
    int r = reclaim(s, s->cfg.gc_low_water);
    if (r) return r;
    r = log_append(s, 0, lpn, 0, data);
    if (!r) s->st.host_writes++;
    return r;
}

int sf_read(sf_t *s, uint32_t lpn, uint8_t *data)
{
    if (s->dead) return SF_ERR_POWER;
    if (lpn >= s->cap) return SF_ERR_RANGE;
    s->st.host_reads++;
    uint32_t ppn = s->l2p[lpn];
    if (ppn == NONE) { memset(data, 0, s->psz); return SF_OK; }
    if (s->lost[lpn]) return SF_ERR_DATA_LOST;
    uint32_t blk = ppn / s->ppb;
    sf_oob_t o;
    int r = n_read(s, blk, ppn % s->ppb, data, &o);
    if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
    int rc = (r == SF_NAND_OK && o.tag == lpn) ? SF_OK : SF_ERR_DATA_LOST;
    if (rc) s->st.uncorrectable_reads++;
#if SF_MUTATE != 4
    if (s->reads[blk] >= s->cfg.rd_threshold) {
        int rr = refresh_user_block(s, blk);
        if (rr == SF_ERR_POWER) return rr;
    }
#endif
    return rc;
}

/* ---------------------------------------------------------------- extents ------------ */

static extent_t *ext_find(const sf_t *s, uint32_t id)
{
    for (uint32_t i = 0; i < s->cfg.max_extents; i++)
        if (s->ext[i].in_use && s->ext[i].id == id) return &s->ext[i];
    return NULL;
}

static uint32_t ext_block_pages(const sf_t *s, const extent_t *e, uint32_t bi)
{
    uint32_t left = e->n_pages - bi * s->epb;
    return left < s->epb ? left : s->epb;
}

static uint64_t ext_max_reads(const sf_t *s, const extent_t *e)
{
    uint64_t m = 0;
    for (uint32_t i = 0; i < e->n_blocks; i++)
        if (e->blocks[i] != NONE && s->reads[e->blocks[i]] > m) m = s->reads[e->blocks[i]];
    return m;
}

/* Blocks Tier U needs to keep its promise, including its spare share and working room. */
static uint32_t user_blocks_needed(const sf_t *s)
{
    uint32_t need = (s->nlpn + s->upb - 1) / s->upb;
    return need + (uint32_t)(((uint64_t)need * s->cfg.op_percent + 99) / 100) + s->cfg.gc_low_water + 2;
}

static bool room_for_extent_blocks(const sf_t *s, uint32_t extra)
{
    uint32_t good = 0, ext = 0;
    for (uint32_t b = 0; b < s->nblk; b++) {
        good += s->state[b] != B_BAD;
        ext += s->state[b] == B_EXTENT;
    }
    for (uint32_t i = 0; i < s->cfg.max_extents; i++)        /* blocks promised but not yet taken */
        if (s->ext[i].in_use && !s->ext[i].committed)
            for (uint32_t k = 0; k < s->ext[i].n_blocks; k++) ext += s->ext[i].blocks[k] == NONE;
    return good >= (uint64_t)ext + extra + user_blocks_needed(s);
}

/* Copy the first n pages of extent block `src` into a fresh block. `first` is the extent
 * index of the block's first page. A destination that fails to program is retired and
 * another one tried. */
static int ext_copy_block(sf_t *s, uint32_t id, uint32_t first, uint32_t n, uint32_t src, uint32_t *out)
{
    for (;;) {
        uint32_t nb;
        int r = reclaim(s, s->cfg.gc_low_water);
        if (r) return r;
        r = alloc_block(s, true, B_EXTENT, &nb);
        if (r) return r;
        bool failed = false;
        for (uint32_t i = 0; i < n && !failed; i++) {
            sf_oob_t o;
            r = n_read(s, src, 1 + i, s->xbuf, &o);
            if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
            if (r != SF_NAND_OK || o.tag != TAG_EXT_BASE + id || o.aux != first + i) {
                s->st.uncorrectable_reads++;
                r = erase_to_free(s, nb);
                return r ? r : SF_ERR_DATA_LOST;
            }
            sf_oob_t no = { .tag = TAG_EXT_BASE + id, .aux = first + i, .seq = ++s->seq };
            r = n_prog(s, nb, 1 + i, s->xbuf, &no);
            if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
            failed = r != SF_NAND_OK;
        }
        if (!failed) { *out = nb; return SF_OK; }
        mark_bad(s, nb);
    }
}

/* Move one block of a committed extent to a fresh block. A power cut can leave both
 * copies on flash; mounting keeps the newest complete one. */
static int extent_move_block(sf_t *s, uint32_t blk)
{
    uint32_t slot = s->ext_of[blk], bi = s->ext_idx[blk], nb;
    extent_t *e = &s->ext[slot];
    bool was = s->in_wl;
    s->in_wl = true;                       /* the collection below must not pick this block */
    int r = ext_copy_block(s, e->id, bi * s->epb, ext_block_pages(s, e, bi), blk, &nb);
    s->in_wl = was;
    if (r) return r;
    e->blocks[bi] = nb;
    s->ext_of[nb] = slot;
    s->ext_idx[nb] = bi;
    s->st.extent_block_moves++;
    return erase_to_free(s, blk);
}

static int meta_write(sf_t *s, uint32_t slot, uint32_t state)
{
    extent_t *e = &s->ext[slot];
    meta_rec m = { META_MAGIC, e->id, e->n_pages, state, e->born_seq, ext_max_reads(s, e) };
    int r = reclaim(s, s->cfg.gc_low_water);
    if (r) return r;
    memset(s->metabuf, 0, s->psz);
    memcpy(s->metabuf, &m, sizeof m);
    r = log_append(s, 0, s->cap + slot, 0, s->metabuf);
    if (!r) e->reads_ckpt = m.reads;
    return r;
}

static int ext_release(sf_t *s, extent_t *e)
{
    int rc = SF_OK;
    for (uint32_t i = 0; i < e->n_blocks && !rc; i++)
        if (e->blocks[i] != NONE) { rc = erase_to_free(s, e->blocks[i]); e->blocks[i] = NONE; }
    if (!rc) { free(e->blocks); memset(e, 0, sizeof *e); }
    return rc;
}

int sf_extent_create(sf_t *s, uint32_t id, uint32_t n_pages)
{
    if (s->dead) return SF_ERR_POWER;
    if (id > EXT_ID_MAX || !n_pages) return SF_ERR_RANGE;
    if (ext_find(s, id)) return SF_ERR_STATE;
    uint32_t slot = NONE, nb = (n_pages + s->epb - 1) / s->epb;
    for (uint32_t i = 0; i < s->cfg.max_extents && slot == NONE; i++) if (!s->ext[i].in_use) slot = i;
    if (slot == NONE || !room_for_extent_blocks(s, nb)) return SF_ERR_FULL;
    extent_t *e = &s->ext[slot];
    *e = (extent_t){ .in_use = true, .id = id, .n_pages = n_pages, .n_blocks = nb, .born_seq = ++s->seq };
    e->blocks = malloc(nb * sizeof(uint32_t));
    for (uint32_t i = 0; i < nb; i++) e->blocks[i] = NONE;
    return SF_OK;
}

int sf_extent_write(sf_t *s, uint32_t id, uint32_t idx, const uint8_t *data)
{
    if (s->dead) return SF_ERR_POWER;
    extent_t *e = ext_find(s, id);
    if (!e || e->committed || idx != e->written) return SF_ERR_STATE;
    if (idx >= e->n_pages) return SF_ERR_RANGE;
    uint32_t bi = idx / s->epb, off = idx % s->epb;
    for (;;) {
        int r;
        if (e->blocks[bi] == NONE) {
            r = reclaim(s, s->cfg.gc_low_water);
            if (r) return r;
            r = alloc_block(s, true, B_EXTENT, &e->blocks[bi]);
            if (r) return r;
        }
        sf_oob_t o = { .tag = TAG_EXT_BASE + id, .aux = idx, .seq = ++s->seq };
        r = n_prog(s, e->blocks[bi], 1 + off, data, &o);
        if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
        if (r == SF_NAND_OK) { e->written++; return SF_OK; }
        /* The block failed: carry the pages already in it to another block and retry. */
        uint32_t failed = e->blocks[bi], nb = NONE;
        if (off) {
            r = ext_copy_block(s, id, bi * s->epb, off, failed, &nb);
            if (r) return r;
        }
        mark_bad(s, failed);
        e->blocks[bi] = nb;
    }
}

int sf_extent_commit(sf_t *s, uint32_t id)
{
    if (s->dead) return SF_ERR_POWER;
    extent_t *e = ext_find(s, id);
    if (!e || e->committed || e->written != e->n_pages) return SF_ERR_STATE;
    uint32_t slot = (uint32_t)(e - s->ext);
    int r = meta_write(s, slot, META_COMMITTED);
    if (r) return r;
    e->committed = true;
    for (uint32_t i = 0; i < e->n_blocks; i++) { s->ext_of[e->blocks[i]] = slot; s->ext_idx[e->blocks[i]] = i; }
    return SF_OK;
}

int sf_extent_delete(sf_t *s, uint32_t id)
{
    if (s->dead) return SF_ERR_POWER;
    extent_t *e = ext_find(s, id);
    if (!e) return SF_ERR_STATE;
    if (e->committed) {
        int r = meta_write(s, (uint32_t)(e - s->ext), META_DELETED);     /* the point of no return */
        if (r) return r;
    }
    return ext_release(s, e);
}

uint32_t sf_extent_pages(const sf_t *s, uint32_t id)
{
    extent_t *e = ext_find(s, id);
    return e && e->committed ? e->n_pages : 0;
}

int sf_extent_locate(const sf_t *s, uint32_t id, uint32_t idx, uint32_t *blk, uint32_t *pg)
{
    extent_t *e = ext_find(s, id);
    if (!e || !e->committed) return SF_ERR_STATE;
    if (idx >= e->n_pages) return SF_ERR_RANGE;
    if (e->blocks[idx / s->epb] == NONE) return SF_ERR_DATA_LOST;
    *blk = e->blocks[idx / s->epb];
    *pg = 1 + idx % s->epb;
    return SF_OK;
}

int sf_extent_read(sf_t *s, uint32_t id, uint32_t idx, uint8_t *data)
{
    uint32_t blk, pg;
    sf_oob_t o;
    if (s->dead) return SF_ERR_POWER;
    int r = sf_extent_locate(s, id, idx, &blk, &pg);
    if (r) return r;
    r = n_read(s, blk, pg, data, &o);
    if (r == SF_NAND_POWER_LOST) return SF_ERR_POWER;
    if (r != SF_NAND_OK || o.tag != TAG_EXT_BASE + id || o.aux != idx) {
        s->st.uncorrectable_reads++;
        return SF_ERR_DATA_LOST;
    }
    return SF_OK;
}

int sf_extent_note_sweeps(sf_t *s, uint32_t id, uint32_t sweeps)
{
    extent_t *e = ext_find(s, id);
    if (!e || !e->committed) return SF_ERR_STATE;
    for (uint32_t i = 0; i < e->n_blocks; i++) {
        if (e->blocks[i] == NONE) continue;
        uint64_t v = s->reads[e->blocks[i]] + (uint64_t)sweeps * ext_block_pages(s, e, i);
        s->reads[e->blocks[i]] = v > 0xFFFFFFFFu ? 0xFFFFFFFFu : (uint32_t)v;
    }
    return SF_OK;
}

int sf_extent_note_marginal(sf_t *s, uint32_t id, uint32_t idx)
{
    uint32_t blk, pg;
    int r = sf_extent_locate(s, id, idx, &blk, &pg);
    if (r) return r;
    if (s->reads[blk] < s->cfg.rd_threshold) s->reads[blk] = s->cfg.rd_threshold;
    return SF_OK;
}

bool sf_extent_needs_refresh(const sf_t *s, uint32_t id)
{
    extent_t *e = ext_find(s, id);
    return e && e->committed && ext_max_reads(s, e) >= s->cfg.rd_threshold;
}

int sf_extent_refresh(sf_t *s, uint32_t id)
{
    if (s->dead) return SF_ERR_POWER;
    extent_t *e = ext_find(s, id);
    if (!e || !e->committed) return SF_ERR_STATE;
    for (uint32_t i = 0; i < e->n_blocks; i++) {
        if (e->blocks[i] == NONE || s->reads[e->blocks[i]] < s->cfg.rd_threshold / 2) continue;
        int r = extent_move_block(s, e->blocks[i]);
        if (r) return r;
    }
    return meta_write(s, (uint32_t)(e - s->ext), META_COMMITTED);
}

int sf_extent_checkpoint(sf_t *s)
{
    if (s->dead) return SF_ERR_POWER;
    for (uint32_t i = 0; i < s->cfg.max_extents; i++) {
        extent_t *e = &s->ext[i];
        if (!e->in_use || !e->committed || ext_max_reads(s, e) == e->reads_ckpt) continue;
        int r = meta_write(s, i, META_COMMITTED);
        if (r) return r;
    }
    return SF_OK;
}

/* ---------------------------------------------------------------- mount -------------- */

typedef struct { uint32_t blk, id, first, present; uint64_t stamp; } ext_cand;

typedef struct {
    sf_t     *s;
    uint64_t *best_seq, max_seq;
} scan_t;

static void scan_user_page(scan_t *sc, uint32_t lpn, uint64_t seq, uint32_t flags, uint32_t ppn)
{
    sf_t *s = sc->s;
    if (seq > sc->max_seq) sc->max_seq = seq;
    if (lpn >= s->nlpn) return;
#if SF_MUTATE == 1
    if (sc->best_seq[lpn] && seq > sc->best_seq[lpn]) return;
#else
    if (seq <= sc->best_seq[lpn]) return;
#endif
    sc->best_seq[lpn] = seq;
    s->l2p[lpn] = ppn;
    s->lost[lpn] = (flags & FLAG_LOST) != 0;
}

static bool is_ext_tag(uint32_t tag) { return tag >= TAG_EXT_BASE && tag <= TAG_EXT_BASE + EXT_ID_MAX; }

void sf_unmount(sf_t *s)
{
    if (!s) return;
    if (s->ext) for (uint32_t i = 0; i < s->cfg.max_extents; i++) free(s->ext[i].blocks);
    free(s->l2p); free(s->p2l); free(s->lost); free(s->state); free(s->ec); free(s->valid);
    free(s->reads); free(s->ext_of); free(s->ext_idx); free(s->sum[0]); free(s->sum[1]);
    free(s->ext); free(s->xbuf); free(s->sumbuf); free(s->zero); free(s->metabuf);
    free(s);
}

sf_t *sf_mount(const sf_nand_ops *ops, const sf_config *cfg, int *err)
{
    int rc = SF_OK;
    uint32_t ppb = ops->pages_per_block, nblk = ops->blocks, psz = ops->page_size;
    *err = SF_ERR_CONFIG;
    if (ppb < 8 || (uint64_t)(ppb - 2) * sizeof(sum_entry) > psz || sizeof(meta_rec) > psz) return NULL;
    if (cfg->gc_low_water < 4 || cfg->rd_threshold < 4 || !cfg->user_capacity_pages) return NULL;

    sf_t *s = calloc(1, sizeof *s);
    s->ops = *ops; s->cfg = *cfg;
    s->nblk = nblk; s->ppb = ppb; s->psz = psz; s->upb = ppb - 2; s->epb = ppb - 1;
    s->cap = cfg->user_capacity_pages;
    s->nlpn = s->cap + cfg->max_extents;
    s->l2p = malloc(s->nlpn * sizeof(uint32_t));
    s->lost = calloc(s->nlpn, 1);
    s->p2l = malloc((size_t)nblk * ppb * sizeof(uint32_t));
    s->state = calloc(nblk, 1);
    s->ec = calloc(nblk, sizeof(uint32_t));
    s->valid = calloc(nblk, sizeof(uint32_t));
    s->reads = calloc(nblk, sizeof(uint32_t));
    s->ext_of = malloc(nblk * sizeof(uint32_t));
    s->ext_idx = calloc(nblk, sizeof(uint32_t));
    s->sum[0] = calloc(ppb, sizeof(sum_entry));
    s->sum[1] = calloc(ppb, sizeof(sum_entry));
    s->ext = calloc(cfg->max_extents ? cfg->max_extents : 1, sizeof(extent_t));
    s->xbuf = malloc(psz); s->sumbuf = calloc(1, psz); s->zero = calloc(1, psz); s->metabuf = malloc(psz);
    s->front[0].blk = s->front[1].blk = NONE;
    memset(s->l2p, 0xFF, s->nlpn * sizeof(uint32_t));
    memset(s->p2l, 0xFF, (size_t)nblk * ppb * sizeof(uint32_t));
    memset(s->ext_of, 0xFF, nblk * sizeof(uint32_t));
    for (uint32_t b = 0; b < nblk; b++) s->state[b] = B_CLOSED;       /* nothing is free until proven */

    scan_t sc = { s, calloc(s->nlpn, sizeof(uint64_t)), 0 };
    ext_cand *cands = calloc(nblk, sizeof *cands);
    uint8_t *erase_me = calloc(nblk, 1), *ec_known = calloc(nblk, 1);
    uint8_t *page = malloc(psz);
    uint32_t n_cand = 0;
    uint64_t ec_sum = 0, ec_n = 0;

    /* Pass 1: read every block's header and its last page; scan the rest of a block only
     * when those two pages do not already say what the block is. */
    for (uint32_t b = 0; b < nblk && !rc; b++) {
        sf_oob_t o;
        if (ops->is_bad(ops->ctx, b)) { s->state[b] = B_BAD; continue; }
        int r = n_read(s, b, 0, page, &o);
        if (r == SF_NAND_POWER_LOST) { rc = SF_ERR_POWER; break; }
        bool hdr = r == SF_NAND_OK && o.tag == TAG_HDR;
        if (hdr) { s->ec[b] = o.erase_count; ec_known[b] = 1; }

        r = n_read(s, b, ppb - 1, page, &o);
        if (r == SF_NAND_POWER_LOST) { rc = SF_ERR_POWER; break; }
        if (hdr && r == SF_NAND_OK && o.tag == TAG_SUMMARY) {
            const sum_entry *e = (const sum_entry *)page;
            if (o.seq > sc.max_seq) sc.max_seq = o.seq;
            for (uint32_t pg = 1; pg <= s->upb; pg++)
                if (e[pg - 1].lpn != NONE) scan_user_page(&sc, e[pg - 1].lpn, e[pg - 1].seq, e[pg - 1].flags, b * ppb + pg);
            continue;
        }
        if (hdr && r == SF_NAND_OK && is_ext_tag(o.tag) && o.aux >= s->epb - 1) {   /* a full extent block */
            if (o.seq > sc.max_seq) sc.max_seq = o.seq;
            cands[n_cand++] = (ext_cand){ b, o.tag - TAG_EXT_BASE, o.aux - (s->epb - 1), s->epb, o.seq };
            s->state[b] = B_EXTENT;
            continue;
        }

        /* Full scan: an open or partly written block, a free block, or one damaged by a
         * power cut. Pages are taken on their own merits. */
        bool any = r != SF_NAND_ERASED, any_good = false;
        uint32_t x_id = 0, x_first = 0, x_n = 0, page_ec = 0;
        uint64_t x_stamp = 0;
        for (uint32_t pg = 1; pg < ppb - 1; pg++) {
            r = n_read(s, b, pg, page, &o);
            if (r == SF_NAND_POWER_LOST) { rc = SF_ERR_POWER; break; }
            if (r == SF_NAND_ERASED) continue;
            any = true;
            if (r != SF_NAND_OK) continue;
            any_good = true;
            if (o.erase_count > page_ec) page_ec = o.erase_count;
            if (is_ext_tag(o.tag)) {
                if (o.seq > sc.max_seq) sc.max_seq = o.seq;
                if (pg == 1) { x_id = o.tag - TAG_EXT_BASE; x_first = o.aux; x_n = 1; x_stamp = o.seq; }
                else if (x_n == pg - 1 && o.tag - TAG_EXT_BASE == x_id && o.aux == x_first + pg - 1) { x_n = pg; x_stamp = o.seq; }
            } else if (o.tag < s->nlpn) {
                scan_user_page(&sc, o.tag, o.seq, o.aux, b * ppb + pg);
            }
        }
        if (rc) break;
        if (!hdr && any_good) { s->ec[b] = page_ec; ec_known[b] = 1; }
        if (!any && hdr) s->state[b] = B_FREE;                     /* erased, with its header */
        else if (!any_good) erase_me[b] = 1;                       /* nothing usable in it */
        else if (x_n) { cands[n_cand++] = (ext_cand){ b, x_id, x_first, x_n, x_stamp }; s->state[b] = B_EXTENT; }
        /* else: a user block that stays closed until collection reclaims it */
    }

    if (!rc && !sc.max_seq) {                 /* blank flash: check that the configuration fits */
        uint32_t good = 0;
        for (uint32_t b = 0; b < nblk; b++) good += s->state[b] != B_BAD;
        if (good < user_blocks_needed(s)) rc = SF_ERR_CONFIG;
    }
    if (!rc) {
        s->seq = sc.max_seq;
        for (uint32_t b = 0; b < nblk; b++) if (ec_known[b]) { ec_sum += s->ec[b]; ec_n++; }
        for (uint32_t b = 0; b < nblk; b++) {
            if (!ec_known[b] && s->state[b] != B_BAD) s->ec[b] = ec_n ? (uint32_t)(ec_sum / ec_n) : 0;
            if (s->state[b] == B_FREE) s->free_count++;
            /* Read history is lost with power: assume each programmed block is half-way. */
            if (s->state[b] == B_CLOSED) s->reads[b] = cfg->rd_threshold / 2;
        }
        for (uint32_t l = 0; l < s->nlpn; l++)
            if (s->l2p[l] != NONE) { s->p2l[s->l2p[l]] = l; s->valid[s->l2p[l] / ppb]++; }
    }

    /* Pass 2: extent records, then match the extent blocks found to them. */
    for (uint32_t slot = 0; slot < cfg->max_extents && !rc; slot++) {
        uint32_t ppn = s->l2p[s->cap + slot];
        sf_oob_t o;
        meta_rec m;
        if (ppn == NONE || s->lost[s->cap + slot]) continue;
        int r = n_read(s, ppn / ppb, ppn % ppb, page, &o);
        if (r == SF_NAND_POWER_LOST) { rc = SF_ERR_POWER; break; }
        if (r != SF_NAND_OK) { s->st.uncorrectable_reads++; continue; }
        memcpy(&m, page, sizeof m);
        if (m.magic != META_MAGIC || m.state != META_COMMITTED || !m.n_pages) continue;
        extent_t *e = &s->ext[slot];
        *e = (extent_t){ .in_use = true, .committed = true, .id = m.id, .n_pages = m.n_pages, .written = m.n_pages,
                         .n_blocks = (m.n_pages + s->epb - 1) / s->epb, .born_seq = m.born_seq, .reads_ckpt = m.reads };
        e->blocks = malloc(e->n_blocks * sizeof(uint32_t));
        for (uint32_t i = 0; i < e->n_blocks; i++) e->blocks[i] = NONE;
    }
    if (!rc) {
        uint32_t *chosen = malloc((n_cand ? n_cand : 1) * sizeof(uint32_t));   /* per candidate: 1 if kept */
        for (uint32_t c = 0; c < n_cand; c++) chosen[c] = 0;
        for (uint32_t slot = 0; slot < cfg->max_extents; slot++) {
            extent_t *e = &s->ext[slot];
            if (!e->in_use) continue;
            for (uint32_t bi = 0; bi < e->n_blocks; bi++) {
                uint32_t need = ext_block_pages(s, e, bi), best = NONE;
                for (uint32_t c = 0; c < n_cand; c++) {
                    const ext_cand *k = &cands[c];
                    if (k->id != e->id || k->first != bi * s->epb || k->stamp <= e->born_seq) continue;
#if SF_MUTATE == 3
                    if (best == NONE) best = c;
#else
                    bool k_ok = k->present >= need, b_ok = best != NONE && cands[best].present >= need;
                    if (best == NONE || (k_ok && !b_ok) || (k_ok == b_ok && (k_ok ? k->stamp > cands[best].stamp : k->present > cands[best].present)))
                        best = c;
#endif
                }
                if (best == NONE) { e->damaged = true; continue; }
                chosen[best] = 1;
                e->blocks[bi] = cands[best].blk;
                if (cands[best].present < need) e->damaged = true;
                s->ext_of[cands[best].blk] = slot;
                s->ext_idx[cands[best].blk] = bi;
                s->reads[cands[best].blk] = e->reads_ckpt > 0xFFFFFFFFu ? 0xFFFFFFFFu : (uint32_t)e->reads_ckpt;
            }
        }
        /* Extent blocks nobody claims: interrupted writes, deleted extents, superseded copies. */
        for (uint32_t c = 0; c < n_cand; c++) if (!chosen[c]) erase_me[cands[c].blk] = 1;
        free(chosen);
    }

    /* Pass 3: clean up. Each erase is safe to repeat if power fails again here. */
    for (uint32_t b = 0; b < nblk && !rc; b++) {
        if (!erase_me[b]) continue;
        s->state[b] = B_CLOSED;
        rc = erase_to_free(s, b);
        s->st.mount_erases++;
    }
    s->st.mount_page_reads = s->st.nand_reads;

    free(sc.best_seq); free(cands); free(erase_me); free(ec_known); free(page);
    if (rc) { sf_unmount(s); *err = rc; return NULL; }
    *err = SF_OK;
    return s;
}

/* ---------------------------------------------------------------- reporting ---------- */

uint32_t sf_capacity_pages(const sf_t *s) { return s->cap; }

void sf_get_stats(const sf_t *s, sf_stats *out)
{
    uint64_t sum = 0, n = 0;
    *out = s->st;
    out->min_erase = NONE; out->max_erase = 0;
    out->free_blocks = s->free_count; out->bad_blocks = 0; out->extent_blocks = 0;
    for (uint32_t b = 0; b < s->nblk; b++) {
        if (s->state[b] == B_BAD) { out->bad_blocks++; continue; }
        out->extent_blocks += s->state[b] == B_EXTENT;
        if (s->ec[b] < out->min_erase) out->min_erase = s->ec[b];
        if (s->ec[b] > out->max_erase) out->max_erase = s->ec[b];
        sum += s->ec[b]; n++;
    }
    out->mean_erase = n ? (double)sum / (double)n : 0.0;
}

int sf_selfcheck(const sf_t *s)
{
    uint32_t free_n = 0, *valid = calloc(s->nblk, sizeof(uint32_t));
    int bad = 0;
    for (uint32_t l = 0; l < s->nlpn; l++) {
        uint32_t p = s->l2p[l];
        if (p == NONE) continue;
        if (p >= s->nblk * s->ppb || s->p2l[p] != l) { bad = 1; break; }
        uint8_t st = s->state[p / s->ppb];
        if (st != B_OPEN && st != B_CLOSED && st != B_BAD) bad = 2;
        valid[p / s->ppb]++;
    }
    for (uint32_t b = 0; b < s->nblk && !bad; b++) {
        free_n += s->state[b] == B_FREE;
        if (s->state[b] != B_BAD && valid[b] != s->valid[b]) bad = 3;
        if (s->state[b] == B_FREE && s->valid[b]) bad = 4;
    }
    if (!bad && free_n != s->free_count) bad = 5;
    for (uint32_t i = 0; i < s->cfg.max_extents && !bad; i++) {
        const extent_t *e = &s->ext[i];
        if (!e->in_use || !e->committed) continue;
        for (uint32_t k = 0; k < e->n_blocks; k++) {
            uint32_t b = e->blocks[k];
            if (b == NONE) { if (!e->damaged) bad = 6; continue; }
            if (s->state[b] != B_EXTENT || s->ext_of[b] != i || s->ext_idx[b] != k) bad = 7;
        }
    }
    free(valid);
    return bad;
}
