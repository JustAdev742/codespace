/* SPDX-License-Identifier: (GPL-2.0 WITH Linux-syscall-note) OR MIT */
/*
 * User-space interface of the Strata weight-path prototype driver (drivers/linux/strata_wp.c).
 *
 * One character device, /dev/strata-wp, for the prototype peripheral that holds the
 * carousel, the Lamina engine and a result memory behind one register block. The product
 * splits this into a storage-side driver (carousel, fed by the flash layer) and a compute
 * driver for the engine; this interface is for bring-up and test.
 *
 *   ioctl(fd, STRATA_WP_GET_CAPS, &caps)      what the hardware was built with
 *   ioctl(fd, STRATA_WP_SET_ACT, &act)        load one lane's activations
 *   ioctl(fd, STRATA_WP_SET_LAYER, &layer)    where the layer's weight tracks are in flash
 *   ioctl(fd, STRATA_WP_SWEEP, &sweep)        stream the weights once; sleeps until the results are stored
 *   pread(fd, buf, n, off)                    results of the last sweep, signed 32-bit, little-endian
 *   ioctl(fd, STRATA_WP_SCRUB, &scrub)        read-disturb counters; acknowledge scrub requests
 *   ioctl(fd, STRATA_WP_TERNARY_SWEEP, &t)    rev B: stream packed ternary weights once with their FP16
 *                                             group scales; results are FP32 bit patterns
 *
 * A sweep sleeps until the results are stored. If that does not happen within its timeout the
 * call fails with ETIMEDOUT; on hardware with STRATA_WP_CAP_ABORT the sweep has then been ended
 * and the next call works, on older hardware every later sweep fails with EBUSY. The same holds
 * when the calling process is killed while it waits. EIO means that the sweep ran and its outcome is
 * wrong; the out fields of the call are filled in then too.
 */
#ifndef _UAPI_STRATA_WP_H
#define _UAPI_STRATA_WP_H

#include <linux/ioctl.h>
#include <linux/types.h>

#define STRATA_WP_MAX_TRACKS 8

struct strata_wp_caps {
	__u32 rows;             /* weight rows processed in parallel */
	__u32 lanes;            /* activation vectors processed against the same weights */
	__u32 tracks;           /* sign plane + magnitude planes */
	__u32 act_chunks;       /* 64-activation chunks per lane */
	__u32 result_words;     /* capacity of the result memory */
	__u32 flags;            /* STRATA_WP_CAP_* */
	__u32 scale_groups;     /* ternary: FP16 scale groups per row block, at most */
	__u32 reserved;
};

#define STRATA_WP_CAP_TERNARY        (1u << 0)   /* the rev B ternary path is built in */
#define STRATA_WP_CAP_ABORT          (1u << 1)   /* a sweep that does not finish is ended by the driver */
#define STRATA_WP_CAP_LONG_TERNARY   (1u << 2)   /* a ternary sweep may hold any number of row blocks that fit the
                                                  * result memory: the driver refills the scale banks as it runs */
#define STRATA_WP_TERNARY_MAX_BLOCKS 2           /* row blocks in a ternary sweep without STRATA_WP_CAP_LONG_TERNARY:
                                                  * one per scale bank */

struct strata_wp_act {
	__u32 lane;
	__u32 count;            /* signed 8-bit activations, at most act_chunks * 64 */
	__u64 data;             /* user pointer */
};

struct strata_wp_layer {
	__u32 chunks;           /* 64-column chunks per weight row */
	__u32 blocks;           /* row blocks; results = blocks * rows * lanes words */
	__u32 pages;            /* flash pages per track */
	__u32 budget;           /* page reads per track before the hardware asks for a scrub */
	__u32 track_base[STRATA_WP_MAX_TRACKS];   /* first flash page of each track */
};

struct strata_wp_sweep {
	__u32 planes;           /* in: magnitude planes to stream, 1 .. tracks - 1 */
	__u32 timeout_ms;       /* in: 0 = driver default */
	__u32 result_blocks;    /* out: row blocks stored */
	__u32 scrub_mask;       /* out: tracks whose read count passed the budget */
	__u32 plane_words;      /* out: plane word-sets the engine has consumed since reset */
	__u32 reserved;
};

struct strata_wp_scrub {
	__u32 ack_mask;         /* in: tracks to acknowledge (clears their counters) */
	__u32 pending_mask;     /* out: requests pending before the acknowledgement */
	__u32 reads[STRATA_WP_MAX_TRACKS];        /* out: page reads per track before the acknowledgement */
};

/*
 * A ternary sweep. The flash holds the sweep's weights packed five trits per byte (base 3, in
 * the engine's order: chunk, row, column), cut into carousel beats and dealt to the tracks
 * round-robin, track 0 first; `beats` per track, padding included. Activations are those of the
 * last STRATA_WP_SET_ACT per lane. Without STRATA_WP_CAP_LONG_TERNARY the two scale banks of the
 * hardware bound a sweep to two row blocks, and larger layers take several sweeps. A scale that is
 * not a finite number makes the call fail with EIO and scale_errors bit 3 set.
 */
struct strata_wp_ternary {
	__u32 chunks;           /* in: 64-column chunks per row block, at most act_chunks */
	__u32 blocks;           /* in: row blocks; at most STRATA_WP_TERNARY_MAX_BLOCKS without STRATA_WP_CAP_LONG_TERNARY */
	__u32 group_chunks;     /* in: chunks per FP16 scale group (2: one scale per 128 weights); divides chunks */
	__u32 beats;            /* in: carousel beats per track */
	__u32 pages;            /* in: flash pages per track */
	__u32 timeout_ms;       /* in: 0 = driver default */
	__u32 track_base[STRATA_WP_MAX_TRACKS];   /* in: first flash page of each track's share */
	__u64 scales;           /* in: user pointer to __u16 FP16 bit patterns, [block][row][group] */
	__u32 result_blocks;    /* out: row blocks stored; results = blocks * rows * lanes FP32 words */
	__u32 bad_bytes;        /* out: packed bytes that were not base-3 code words, since reset */
	__u32 scale_errors;     /* out: the scale stage's error flags; 0 on success */
	__u32 reserved;
};

#define STRATA_WP_GET_CAPS   _IOR('S', 0x01, struct strata_wp_caps)
#define STRATA_WP_SET_ACT    _IOW('S', 0x02, struct strata_wp_act)
#define STRATA_WP_SET_LAYER  _IOW('S', 0x03, struct strata_wp_layer)
#define STRATA_WP_SWEEP      _IOWR('S', 0x04, struct strata_wp_sweep)
#define STRATA_WP_SCRUB      _IOWR('S', 0x05, struct strata_wp_scrub)
#define STRATA_WP_TERNARY_SWEEP _IOWR('S', 0x06, struct strata_wp_ternary)

#endif
