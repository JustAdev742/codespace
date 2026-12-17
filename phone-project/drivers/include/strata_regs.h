/* SPDX-License-Identifier: (GPL-2.0 OR MIT) */
/*
 * Register map of the Strata weight tier (carousel) and the Lamina NPU.
 *
 * One definition shared by the RTL prototype's firmware (soc/firmware/main.c, exercised in
 * simulation by soc/run_proto.py) and by the Linux driver
 * (drivers/linux/strata_wp.c). The RTL that implements it is soc/rtl/strata_periph.v,
 * memory/rtl/strata_carousel.v and npu/rtl/lamina_gemv.sv (ternary path: memory/rtl/strata_trit_unpack.v,
 * npu/rtl/lamina_scale.v). Offsets are from each block's base;
 * all registers are 32 bits, little-endian.
 */
#ifndef STRATA_REGS_H
#define STRATA_REGS_H

/* ---- carousel: schedule-driven reader of bit-plane weight tracks in flash */
#define CAR_CTRL            0x00    /* W: bit 0 starts a sweep.  R: status */
#define   CAR_CTRL_START        (1u << 0)
#define   CAR_STAT_BUSY         (1u << 0)
#define   CAR_STAT_DONE         (1u << 1)   /* sticky until the next start */
#define CAR_PLANES          0x04    /* magnitude planes to stream this sweep (1..NMAG); lower planes are never read */
#define CAR_CHUNKS          0x08    /* 64-column chunks per weight row */
#define CAR_BLOCKS          0x0C    /* row blocks in the layer */
#define CAR_PAGES           0x10    /* flash pages per track for this layer */
#define CAR_BUDGET          0x14    /* page reads allowed per track before a scrub is requested */
#define CAR_SCRUB           0x18    /* R: one bit per track whose read count passed the budget.  W1C, also clears that track's counter */
#define CAR_TRACK_BASE(t)   (0x20 + 4 * (t))   /* first flash page of track t; track 0 is the sign plane, then magnitude planes MSB first */
#define CAR_TRACK_READS(t)  (0x40 + 4 * (t))   /* R: page reads of track t since its last scrub */

/* ---- Lamina: bit-plane matrix-vector engine */
#define NPU_TRUNC           0x00    /* left shift applied to magnitudes when low planes are skipped (NMAG - planes) */
#define NPU_ACT_ADDR        0x04    /* activation write pointer: lane[23:16], chunk[15:8], word[3:0] (4 activations per word) */
#define NPU_ACT_DATA        0x08    /* W: four signed 8-bit activations at the pointer */
#define NPU_PLANE_WORDS     0x0C    /* R: plane word-sets consumed since reset or the last abort (diagnostic) */
#define NPU_RESULT_BLOCKS   0x10    /* R: row blocks whose results are captured.  W: any value restarts capture */
/* rev B ternary path (present when SYS_CAPS2_TERNARY is set) */
#define NPU_MODE            0x14    /* RW: NPU_MODE_TERNARY selects packed-trit sweeps; 0 = bit-plane sweeps */
#define   NPU_MODE_TERNARY      (1u << 0)
#define NPU_TRIT_CHUNKS     0x18    /* 64-column chunks per row block in the packed stream */
#define NPU_TRIT_BLOCKS     0x1C    /* row blocks in this sweep's packed stream */
#define NPU_GROUP_CHUNKS    0x20    /* chunks per scale group (2 for one FP16 scale per 128 weights) */
#define NPU_SCALE_NGROUPS   0x24    /* scale groups per row block, minus one */
#define NPU_SCALE_CMD       0x28    /* W: write the staged scale word to (bank, group), or publish a bank */
#define   NPU_SCALE_PUBLISH     (1u << 16)
#define   NPU_SCALE_BANK(b)     ((unsigned)(b) << 8)
#define NPU_SCALE_STATUS    0x2C    /* R: [1:0] scale banks still in use, [12:8] error flags (sticky until an abort) */
#define   NPU_SCALE_BUSY(v)     ((v) & 3u)
#define   NPU_SCALE_ERR(v)      (((v) >> 8) & 0x1fu)
#define NPU_TRIT_BAD_BYTES  0x30    /* R: packed bytes that were not base-3 code words */
#define NPU_SCALE_DATA(k)   (0x40 + 4 * (k))   /* staged scale word: row r's FP16 scale in bits [16r +: 16] of the rows*16-bit word */

/* ---- system block of the prototype peripheral (soc/rtl/strata_periph.v) */
#define SYS_ID              0x00    /* R: SYS_ID_VALUE */
#define   SYS_ID_VALUE          0x53545231u         /* "STR1" */
#define SYS_CAPS            0x04    /* R: what this instance was built with */
#define   SYS_CAPS_ROWS(v)      ((v) & 0xff)
#define   SYS_CAPS_LANES(v)     (((v) >> 8) & 0xff)
#define   SYS_CAPS_TRACKS(v)    (((v) >> 16) & 0xf)     /* sign plane + magnitude planes */
#define   SYS_CAPS_ACT_CHUNKS(v) (((v) >> 20) & 0xff)   /* 64-activation chunks per lane */
#define   SYS_CAPS_RES_AW(v)    (((v) >> 28) & 0xf)     /* log2 of result words */
#define SYS_IRQ_EN          0x08    /* RW: which SYS_IRQ_* bits raise the interrupt line */
#define SYS_IRQ_STATUS      0x0C    /* R: pending events.  W: 1 clears SYS_IRQ_SWEEP and SYS_IRQ_BANK */
#define   SYS_IRQ_SWEEP         (1u << 0)   /* carousel finished and every result block is in the result memory */
#define   SYS_IRQ_SCRUB         (1u << 1)   /* CAR_SCRUB is non-zero; cleared by acknowledging there */
#define   SYS_IRQ_BANK          (1u << 2)   /* a scale bank became free: the next row block's scales can go in */
#define SYS_STATUS          0x10    /* R */
#define   SYS_STATUS_RUNNING    (1u << 0)   /* a sweep is running */
#define   SYS_STATUS_ABORTING   (1u << 1)   /* an abort is in progress; a start is ignored until it clears */
#define SYS_CAPS2           0x14    /* R: later capabilities; 0 on the first hardware */
#define   SYS_CAPS2_TERNARY     (1u << 0)
#define   SYS_CAPS2_ABORT       (1u << 1)   /* SYS_CTRL_ABORT and SYS_STATUS_ABORTING exist */
#define   SYS_CAPS2_BLOCK_GATE  (1u << 2)   /* a ternary sweep may hold more row blocks than scale banks (SYS_IRQ_BANK) */
#define   SYS_CAPS2_SCALE_UNITS(v) (((v) >> 8) & 0xff)
#define   SYS_CAPS2_SCALE_NG_BITS(v) (((v) >> 16) & 0xf)
#define SYS_CTRL            0x18    /* W */
#define   SYS_CTRL_ABORT        (1u << 0)   /* end the sweep: the flash side drains, the engine and the scale banks are
                                             * reset, results and pending sweep and bank events are dropped; activations,
                                             * configuration and read counters stay */

/* ---- result memory of the prototype: signed 32-bit dot products (FP32 bit patterns in ternary sweeps),
 *      index = (block * rows + row) * lanes + lane */
#define RESULT_WORD(i)      (4 * (i))

#endif
