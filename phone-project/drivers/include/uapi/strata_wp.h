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
	__u32 reserved[3];
};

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

#define STRATA_WP_GET_CAPS   _IOR('S', 0x01, struct strata_wp_caps)
#define STRATA_WP_SET_ACT    _IOW('S', 0x02, struct strata_wp_act)
#define STRATA_WP_SET_LAYER  _IOW('S', 0x03, struct strata_wp_layer)
#define STRATA_WP_SWEEP      _IOWR('S', 0x04, struct strata_wp_sweep)
#define STRATA_WP_SCRUB      _IOWR('S', 0x05, struct strata_wp_scrub)

#endif
